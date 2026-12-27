# Step 2 (B3): loads seed-output/ into the emulator. Safe to run again: puts replace whole items.
# Run from the repo root after step02-create-resources.ps1 and step02-seed-generate.mjs:
#   .\scripts\step02-seed-load.ps1
# -CheckOnly writes nothing, it only compares: a normal run repairs a changed row before it can report it.
[CmdletBinding()]   # an unknown parameter is an error, not ignored
param(
    [ValidateRange(1, 100000)][int]$MaxCalls = 500,
    [ValidateRange(1, 16)][int]$Workers = 6,
    [switch]$CheckOnly
)

. "$PSScriptRoot\lab-common.ps1"
. "$PSScriptRoot\step02-seed-batch.ps1"

$out = Join-Path (Split-Path $PSScriptRoot) 'seed-output'
if (-not (Test-Path "$out\manifest.json")) { throw 'seed-output is missing. Run: node scripts/step02-seed-generate.mjs' }
foreach ($t in $SitesTable, $MetricsTable) { if (-not (Test-Table $t)) { throw "table $t is missing. Run step02-create-resources.ps1" } }
if (-not (Test-Bucket $RawBucket)) { throw "bucket $RawBucket is missing. Run step02-create-resources.ps1" }

# Rows that have already expired would only wait for TTL to delete them.
$now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$siteItems = [IO.File]::ReadAllLines("$out\sites.jsonl")
$allRows = [IO.File]::ReadAllLines("$out\metrics.jsonl")
$rows = @($allRows | Where-Object { $_ -notmatch '"expiresAt":\{"N":"(\d+)"\}' -or [long]$Matches[1] -gt $now })
# The rows of the site total live longer than the others and would hide that all the others are gone.
$hourly = @($rows | Where-Object { $_ -match '"expiresAt"' -and $_ -notmatch '"pk":\{"S":"SITE#[^#"]+#global"\}' }).Count
Write-Host "metric rows: $($rows.Count) to use, $($allRows.Count - $rows.Count) expired and skipped"
if ($hourly -eq 0) { Write-Warning 'no hourly row left, except perhaps those of the site total (global): generate again with a base date closer to today' }

if (-not $CheckOnly) {
    $batches = [math]::Ceiling($siteItems.Count / 25) + [math]::Ceiling($rows.Count / 25)
    $objects = @(Get-ChildItem "$out\raw" -Recurse -File).Count
    $calls = $batches + $objects
    Write-Host "requests: $calls = $batches BatchWriteItem + $objects PutObject (limit $MaxCalls)"
    if ($calls -gt $MaxCalls) { throw "too many calls. Generate less data or pass -MaxCalls $calls" }

    # Each AWS CLI call starts a new process and takes seconds, so several workers share the calls.
    # It is safe in any order: no two requests touch the same item.
    $worker = {
        param($scripts, $requestFile, [string[]]$requests)
        . "$scripts\lab-common.ps1"          # every worker runs the emulator guard again
        . "$scripts\step02-seed-batch.ps1"
        # In a job, 'Stop' would end at the first line of stderr and hide the AWS message.
        # Failures still stop the worker, because Invoke-Aws throws on a bad exit code.
        $ErrorActionPreference = 'Continue'
        $send = {
            param($json)
            [IO.File]::WriteAllText($requestFile, $json)   # UTF-8 without BOM, which the CLI needs
            Invoke-Aws dynamodb batch-write-item --request-items "file://$($requestFile -replace '\\','/')" --output json
        }
        foreach ($request in $requests) { Send-Batch $request $send }
        Remove-Item $requestFile
    }
    function Get-Requests([string]$table, [string[]]$items) {
        for ($i = 0; $i -lt $items.Count; $i += 25) {
            $puts = $items[$i..([math]::Min($i + 24, $items.Count - 1))] | ForEach-Object { "{`"PutRequest`":{`"Item`":$_}}" }
            "{`"$table`":[$($puts -join ',')]}"
        }
    }
    $requests = @(Get-Requests $SitesTable $siteItems) + @(Get-Requests $MetricsTable $rows)
    $jobs = for ($w = 0; $w -lt [math]::Min($Workers, $requests.Count); $w++) {
        $share = @(for ($i = $w; $i -lt $requests.Count; $i += $Workers) { $requests[$i] })
        Start-Job -ScriptBlock $worker -ArgumentList $PSScriptRoot, "$out\request-$w.json", $share
    }
    try {
        $jobs | Wait-Job | Out-Null
        $jobs | Receive-Job -ErrorAction Continue   # show every message, then stop if a worker failed
        if ($jobs.State -contains 'Failed') { throw 'a worker failed, see the errors above. Fix it and run again.' }
    } finally { $jobs | Remove-Job -Force }
    Write-Host "tables loaded: $($siteItems.Count) + $($rows.Count) items"

    # Only the raw folder: manifest.json holds the (fake) API keys and must not be uploaded.
    Invoke-Aws s3 cp "$out\raw" "s3://$RawBucket/raw" --recursive --only-show-errors
    Write-Host "$RawBucket loaded"
}

# Read everything back and compare values, not only counts.
Invoke-Aws dynamodb scan --table-name $SitesTable --consistent-read --output json | Out-File "$out\scan-sites.json" -Encoding ascii
Invoke-Aws dynamodb scan --table-name $MetricsTable --consistent-read --output json | Out-File "$out\scan-metrics.json" -Encoding ascii
Invoke-Aws s3api list-objects-v2 --bucket $RawBucket --prefix raw/ --query 'Contents[].[Key,ETag]' --output json | Out-File "$out\scan-raw.json" -Encoding ascii
& node "$PSScriptRoot\step02-seed-compare.mjs" $out $now
if ($LASTEXITCODE -ne 0) { throw 'the emulator does not hold what was generated' }
Write-Host 'OK: tables and bucket match seed-output'
