# Step 2 hand check: runs the S3 and DynamoDB operations the lab design needs against the
# local emulator, and prints PASS/FAIL for each. It covers what the fidelity traces did not
# prove (see Docs/Learn/02-s3-dynamodb-tenant-model.md).
#
# Prerequisites: emulator running (emulator/run.ps1) and variables set in THIS terminal:
#   . .\emulator\env.ps1
# Run from the repo root:  .\scripts\step02-capability-check.ps1
# It creates a temporary bucket and table (names start with "cap-check") and deletes them at the end.

$ErrorActionPreference = 'Continue'
$run = Get-Date -Format 'yyyyMMddHHmmss'
$bucket = "cap-check-$run"
$table = "cap-check-$run"
$tmp = Join-Path ([System.IO.Path]::GetTempPath()) "cap-check-$run"
New-Item -ItemType Directory -Force $tmp | Out-Null
$script:results = @()

function Test-Step([string]$name, [scriptblock]$body) {
    try {
        $out = & $body
        if ($LASTEXITCODE -ne 0) { throw "aws exited with $LASTEXITCODE" }
        $script:results += [pscustomobject]@{ Check = $name; Result = 'PASS'; Detail = '' }
        return $out
    } catch {
        $script:results += [pscustomobject]@{ Check = $name; Result = 'FAIL'; Detail = $_.Exception.Message }
    }
}

function Write-Json([string]$file, $obj) {
    # aws CLI reads file:// JSON reliably; inline JSON breaks on PowerShell quoting.
    $path = Join-Path $tmp $file
    $obj | ConvertTo-Json -Depth 10 | Set-Content -Path $path -Encoding ascii
    return "file://$($path -replace '\\','/')"
}

# Guard: the emulator must be the target, never real AWS.
$who = aws sts get-caller-identity --query Account --output text
if ($who -ne '000000000000') {
    Write-Host "Stop: account is '$who', not 000000000000. Run . .\emulator\env.ps1 first." -ForegroundColor Red
    return
}

# ---------- S3 ----------
Test-Step 's3:CreateBucket' { aws s3api create-bucket --bucket $bucket | Out-Null } | Out-Null
"hello" | Set-Content -Path (Join-Path $tmp 'obj.txt') -Encoding ascii -NoNewline
$objFile = Join-Path $tmp 'obj.txt'
Test-Step 's3:PutObject (key with site/date prefix)' {
    aws s3api put-object --bucket $bucket --key 'raw/site-1/2026/12/25/10/e1.json' --body $objFile | Out-Null
} | Out-Null
Test-Step 's3:GetObject' {
    aws s3api get-object --bucket $bucket --key 'raw/site-1/2026/12/25/10/e1.json' (Join-Path $tmp 'out.txt') | Out-Null
    if ((Get-Content (Join-Path $tmp 'out.txt') -Raw) -ne 'hello') { throw 'body mismatch' }
} | Out-Null
Test-Step 's3:ListObjectsV2 with Prefix' {
    # --no-paginate: with auto-pagination the CLI v2 drops KeyCount from the output.
    $n = aws s3api list-objects-v2 --bucket $bucket --prefix 'raw/site-1/2026/12/25/' --no-paginate --query 'KeyCount' --output text
    if ($n -ne '1') { throw "expected KeyCount 1, got $n" }
} | Out-Null
$lifecycle = Write-Json 'lifecycle.json' @{ Rules = @(@{ ID = 'raw-retention'; Status = 'Enabled'; Filter = @{ Prefix = 'raw/' }; Expiration = @{ Days = 7 } }) }
Test-Step 's3:PutBucketLifecycleConfiguration (expire raw/ after 7 days)' {
    aws s3api put-bucket-lifecycle-configuration --bucket $bucket --lifecycle-configuration $lifecycle | Out-Null
} | Out-Null
Test-Step 's3:GetBucketLifecycleConfiguration returns the rule' {
    $id = aws s3api get-bucket-lifecycle-configuration --bucket $bucket --query 'Rules[0].ID' --output text
    if ($id -ne 'raw-retention') { throw "got '$id'" }
} | Out-Null

# ---------- DynamoDB ----------
Test-Step 'dynamodb:CreateTable (string pk + string sk, on-demand)' {
    aws dynamodb create-table --table-name $table `
        --attribute-definitions AttributeName=pk,AttributeType=S AttributeName=sk,AttributeType=S `
        --key-schema AttributeName=pk,KeyType=HASH AttributeName=sk,KeyType=RANGE `
        --billing-mode PAY_PER_REQUEST | Out-Null
    aws dynamodb wait table-exists --table-name $table
} | Out-Null
Test-Step 'dynamodb:UpdateTimeToLive + DescribeTimeToLive' {
    aws dynamodb update-time-to-live --table-name $table --time-to-live-specification 'Enabled=true,AttributeName=expiresAt' | Out-Null
    $s = aws dynamodb describe-time-to-live --table-name $table --query 'TimeToLiveDescription.TimeToLiveStatus' --output text
    if ($s -notin 'ENABLED', 'ENABLING') { throw "status $s" }
} | Out-Null

$pk = 'SITE#site-1#bidder#appnexus'
Test-Step 'dynamodb:UpdateItem ADD counters, three times (atomic increment)' {
    foreach ($i in 1..3) {
        aws dynamodb update-item --table-name $table `
            --key (Write-Json 'key-h10.json' @{ pk = @{ S = $pk }; sk = @{ S = 'H#2026-12-25T10' } }) `
            --update-expression 'ADD requests :n, wins :w' `
            --expression-attribute-values (Write-Json 'inc.json' @{ ':n' = @{ N = '1' }; ':w' = @{ N = '2' } }) | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'update-item failed' }
    }
    $r = aws dynamodb get-item --table-name $table --key (Write-Json 'key-h10.json' @{ pk = @{ S = $pk }; sk = @{ S = 'H#2026-12-25T10' } }) `
        --query 'Item.[requests.N,wins.N]' --output text
    if (($r -split '\s+') -join ',' -ne '3,6') { throw "expected 3,6 got $r" }
} | Out-Null

Test-Step 'dynamodb:PutItem hourly items' {
    foreach ($h in '11', '12', '13') {
        aws dynamodb put-item --table-name $table `
            --item (Write-Json "item-$h.json" @{ pk = @{ S = $pk }; sk = @{ S = "H#2026-12-25T$h" }; requests = @{ N = '1' }; expiresAt = @{ N = '1893456000' } }) | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'put-item failed' }
    }
}  | Out-Null

Test-Step 'dynamodb:Query sort key BETWEEN (expects 3 items: T10 to T12)' {
    $n = aws dynamodb query --table-name $table `
        --key-condition-expression 'pk = :p AND sk BETWEEN :a AND :b' `
        --expression-attribute-values (Write-Json 'q-between.json' @{ ':p' = @{ S = $pk }; ':a' = @{ S = 'H#2026-12-25T10' }; ':b' = @{ S = 'H#2026-12-25T12' } }) `
        --query 'Count' --output text
    if ($n -ne '3') { throw "expected 3 got $n" }
} | Out-Null

Test-Step 'dynamodb:Query sort key begins_with (expects 4 items: all H# on that day)' {
    $n = aws dynamodb query --table-name $table `
        --key-condition-expression 'pk = :p AND begins_with(sk, :s)' `
        --expression-attribute-values (Write-Json 'q-begins.json' @{ ':p' = @{ S = $pk }; ':s' = @{ S = 'H#2026-12-25' } }) `
        --query 'Count' --output text
    if ($n -ne '4') { throw "expected 4 got $n" }
} | Out-Null

$batch = Write-Json 'batch.json' @{ $table = @(
    @{ PutRequest = @{ Item = @{ pk = @{ S = 'SITE#site-1#adunit#top' }; sk = @{ S = 'D#2026-12-25' }; requests = @{ N = '5' } } } },
    @{ PutRequest = @{ Item = @{ pk = @{ S = 'SITE#site-1#adunit#top' }; sk = @{ S = 'D#2026-12-26' }; requests = @{ N = '7' } } } }
) }
Test-Step 'dynamodb:BatchWriteItem (2 puts, no UnprocessedItems)' {
    $u = aws dynamodb batch-write-item --request-items $batch --query 'UnprocessedItems' --output json
    if ($u -notmatch '^\{\s*\}$') { throw "unprocessed: $u" }
} | Out-Null

# ---------- Cleanup ----------
aws s3 rm "s3://$bucket" --recursive 2>$null | Out-Null
aws s3api delete-bucket --bucket $bucket 2>$null | Out-Null
aws dynamodb delete-table --table-name $table 2>$null | Out-Null
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue

$script:results | Format-Table -AutoSize -Wrap
$failed = @($script:results | Where-Object Result -eq 'FAIL').Count
Write-Host ("{0} checks, {1} failed" -f $script:results.Count, $failed)
