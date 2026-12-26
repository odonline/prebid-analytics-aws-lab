# Step 2 (B2): creates the tables, TTL, bucket and lifecycle rule of ADR 0002 on the emulator.
# Safe to run again: existing resources are checked and kept.
# Run from the repo root with the emulator running:  .\scripts\step02-create-resources.ps1
param([ValidateRange(1, 3650)][int]$RawRetentionDays = 7)

. "$PSScriptRoot\lab-common.ps1"

function New-LabTable([string]$name) {
    if (Test-Table $name) {
        Write-Host "table $name exists"
    } else {
        # Quoted: unquoted commas would make PowerShell split each value into an array.
        Invoke-Aws dynamodb create-table --table-name $name `
            --attribute-definitions 'AttributeName=pk,AttributeType=S' 'AttributeName=sk,AttributeType=S' `
            --key-schema 'AttributeName=pk,KeyType=HASH' 'AttributeName=sk,KeyType=RANGE' `
            --billing-mode PAY_PER_REQUEST | Out-Null
        Invoke-Aws dynamodb wait table-exists --table-name $name
        Write-Host "table $name created"
    }

    # A table with the right name can still have the wrong shape.
    $t = (Invoke-Aws dynamodb describe-table --table-name $name --query Table --output json) -join '' | ConvertFrom-Json
    $keys = ($t.KeySchema | ForEach-Object { "$($_.AttributeName):$($_.KeyType)" }) -join ','
    $types = ($t.AttributeDefinitions | Sort-Object AttributeName | ForEach-Object { "$($_.AttributeName):$($_.AttributeType)" }) -join ','
    $billing = $t.BillingModeSummary.BillingMode
    if ($keys -ne 'pk:HASH,sk:RANGE' -or $types -ne 'pk:S,sk:S' -or $billing -ne 'PAY_PER_REQUEST') {
        throw "table $name has keys=$keys types=$types billing=$billing. Delete it and run again."
    }
}

New-LabTable $SitesTable
New-LabTable $MetricsTable

# Enabling TTL twice is an error, so check first.
$ttl = (Invoke-Aws dynamodb describe-time-to-live --table-name $MetricsTable --query TimeToLiveDescription --output json) -join '' | ConvertFrom-Json
if ($ttl.TimeToLiveStatus -in 'ENABLED', 'ENABLING') {
    if ($ttl.AttributeName -ne 'expiresAt') { throw "TTL uses '$($ttl.AttributeName)', expected 'expiresAt'." }
    Write-Host "TTL on $MetricsTable.expiresAt exists"
} else {
    Invoke-Aws dynamodb update-time-to-live --table-name $MetricsTable `
        --time-to-live-specification 'Enabled=true,AttributeName=expiresAt' | Out-Null
    Write-Host "TTL on $MetricsTable.expiresAt enabled"
}

if (Test-Bucket $RawBucket) {
    Write-Host "bucket $RawBucket exists"
} else {
    Invoke-Aws s3api create-bucket --bucket $RawBucket | Out-Null
    Write-Host "bucket $RawBucket created"
}

# put replaces the whole lifecycle configuration of the bucket, so running it again is safe.
$rules = @{ Rules = @(@{ ID = 'raw-retention'; Status = 'Enabled'; Filter = @{ Prefix = 'raw/' }; Expiration = @{ Days = $RawRetentionDays } }) }
$file = Join-Path ([System.IO.Path]::GetTempPath()) 'prebid-lab-lifecycle.json'
$rules | ConvertTo-Json -Depth 5 | Set-Content -Path $file -Encoding ascii
Invoke-Aws s3api put-bucket-lifecycle-configuration --bucket $RawBucket `
    --lifecycle-configuration "file://$($file -replace '\\','/')" | Out-Null
Remove-Item $file

# Read the final state back instead of trusting the calls above.
$days = Invoke-Aws s3api get-bucket-lifecycle-configuration --bucket $RawBucket --query 'Rules[0].Expiration.Days' --output text
$status = Invoke-Aws dynamodb describe-time-to-live --table-name $MetricsTable --query TimeToLiveDescription.TimeToLiveStatus --output text
if ($days -ne "$RawRetentionDays") { throw "lifecycle days is '$days', expected $RawRetentionDays" }
Write-Host "OK: $SitesTable, $MetricsTable (TTL $status), $RawBucket (raw/ expires after $days days)"
