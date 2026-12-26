# Step 2 (B4): AP2, the write pattern. Sends the same batch twice and shows which writes count double.
# It uses a test site that is not in the seed and deletes it at the end: the seed rows are never touched.
# Run from the repo root after step02-seed-load.ps1:
#   .\scripts\step02-double-count.ps1
[CmdletBinding()]
param()

. "$PSScriptRoot\lab-common.ps1"

$out = Join-Path (Split-Path $PSScriptRoot) 'seed-output'
if (-not (Test-Path "$out\manifest.json")) { throw 'seed-output is missing. Generate and load the seed first (lesson 02, B3).' }
& node "$PSScriptRoot\step02-double-count.mjs" $out $SitesTable $MetricsTable
if ($LASTEXITCODE -ne 0) { throw 'could not write the requests' }
$dir = "$out\double-count"
$uri = "file://$($dir -replace '\\', '/')"
$info = Get-Content "$dir\info.json" -Raw | ConvertFrom-Json
$updates = @(Get-ChildItem $dir -Filter 'update-*.json' | Sort-Object Name)

function Remove-TestSite {
    $json = Invoke-Aws dynamodb batch-write-item --cli-input-json "$uri/cleanup.json" --output json
    if (@(($json -join '' | ConvertFrom-Json).UnprocessedItems.PSObject.Properties).Count) { throw 'some test rows were not deleted, run the script again' }
    Invoke-Aws s3 rm "s3://$RawBucket/raw/$($info.siteId)/" --recursive --only-show-errors
}

# True if the item was created, false if the condition refused it. Any other error stops the script.
function Add-DimensionItem {
    $ErrorActionPreference = 'Continue'   # with 'Stop', the first line of stderr would end the script
    $text = (& aws dynamodb put-item --cli-input-json "$uri/dimension.json" 2>&1 | ForEach-Object { "$_" }) -join ' '
    if ($LASTEXITCODE -eq 0) { return $true }
    if ($text -cmatch 'ConditionalCheckFailedException') { return $false }
    throw "put-item failed for another reason: $text"
}

# Sends the batch once. Returns how many rows hold exactly $times times the batch, and the global hourly row.
function Send-TestBatch([int]$times) {
    $exact = 0
    foreach ($file in $updates) {
        $request = Get-Content $file.FullName -Raw | ConvertFrom-Json
        $new = ((Invoke-Aws dynamodb update-item --cli-input-json "$uri/$($file.Name)" --output json) -join '' | ConvertFrom-Json).Attributes
        $wrong = @($request.ExpressionAttributeNames.PSObject.Properties | Where-Object {
            $added = [long]$request.ExpressionAttributeValues.($_.Name -replace '#', ':').N
            # A missing counter is wrong, even if 0 was added: missing means "no data" (B1.4).
            $null -eq $new.($_.Value) -or [long]$new.($_.Value).N -ne $times * $added
        })
        if ($wrong.Count -eq 0) { $exact++ }
        if ($new.pk.S -clike '*#global' -and $new.sk.S -clike 'H#*') { $global = $new }
    }
    $created = Add-DimensionItem
    Invoke-Aws s3api put-object --bucket $RawBucket --key $info.rawKey --body "$dir\batch.jsonl" | Out-Null
    $objects = Invoke-Aws s3api list-objects-v2 --bucket $RawBucket --prefix "raw/$($info.siteId)/" --query 'length(Contents)' --output text
    [pscustomobject]@{
        Send = $times; ExactRows = $exact; Requests = [long]$global.requests.N; RenderedRevenue = [long]$global.renderedRevenue.N
        DimensionItem = $(if ($created) { 'created' } else { 'refused' }); RawObjects = [int]$objects
    }
}

Remove-TestSite   # in case an earlier run was interrupted
try {
    Write-Host "one batch of $($info.events) events = $($updates.Count) UpdateItem calls"
    $first = Send-TestBatch 1
    $second = Send-TestBatch 2
    $first, $second | Format-Table -AutoSize | Out-String | Write-Host
    $n = $updates.Count
    $ok = $first.ExactRows -eq $n -and $second.ExactRows -eq $n -and
        $second.RenderedRevenue -eq 2 * $first.RenderedRevenue -and $first.RenderedRevenue -gt 0 -and
        $first.DimensionItem -eq 'created' -and $second.DimensionItem -eq 'refused' -and
        $first.RawObjects -eq 1 -and $second.RawObjects -eq 1
    if (-not $ok) { throw 'the result is not the expected one, see the table above' }
} finally {
    Remove-TestSite
    Remove-Item $dir -Recurse
}
Write-Host 'OK: every counter doubled, the dimension item and the raw object did not. Test site deleted.'
