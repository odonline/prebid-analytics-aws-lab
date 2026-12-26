# Step 2 (B3): tests the retry logic with fake responses. Needs no emulator.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\step02-seed-batch.ps1"

$item = '{"t":[{"PutRequest":{"Item":{"pk":{"S":"a#b"},"settings":{"M":{"deep":{"M":{"n":{"N":"1"}}}}}}}}]}'
$script:sent = @()

# Unprocessed once, then accepted: the same item must be sent again, complete.
Send-Batch $item { param($json) $script:sent += $json; if ($script:sent.Count -eq 1) { "{`"UnprocessedItems`":$item}" } else { '{"UnprocessedItems":{}}' } } -BaseDelayMs 1
if ($script:sent.Count -ne 2) { throw "FAIL: expected 2 calls, got $($script:sent.Count)" }
if ($script:sent[1] -ne $item) { throw "FAIL: resent item changed: $($script:sent[1])" }
Write-Host 'PASS unprocessed items are sent again, unchanged'

# Never accepted: it must stop with an error, not report success.
$script:calls = 0; $failed = $false
try { Send-Batch $item { param($json) $script:calls++; "{`"UnprocessedItems`":$item}" } -MaxRetries 3 -BaseDelayMs 1 } catch { $failed = $true }
if (-not $failed -or $script:calls -ne 4) { throw "FAIL: failed=$failed calls=$script:calls, expected True and 4" }
Write-Host 'PASS gives up with an error after the retry limit'
