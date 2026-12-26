# Step 2 (B4), gap 4: do ADD counters work on a table with a global secondary index?
# It uses its own temporary table. The lab tables have no secondary index.
# Run from the repo root:  .\scripts\step02-index-counters.ps1
[CmdletBinding()]
param()

. "$PSScriptRoot\lab-common.ps1"

$table = 'prebid-lab-index-check'
$tmp = Join-Path ([IO.Path]::GetTempPath()) $table
New-Item -ItemType Directory -Force $tmp | Out-Null
# JSON goes through files: PowerShell breaks the quotes of inline JSON.
function Write-Json([string]$name, $value) {
    [IO.File]::WriteAllText("$tmp\$name.json", ($value | ConvertTo-Json -Depth 10))
    "file://$("$tmp\$name.json" -replace '\\', '/')"
}
function Remove-CheckTable {
    if (Test-Table $table) {
        Invoke-Aws dynamodb delete-table --table-name $table | Out-Null
        Invoke-Aws dynamodb wait table-not-exists --table-name $table
    }
}
# The index is sorted by revenue, highest first.
function Get-Ranking {
    $json = Invoke-Aws dynamodb query --table-name $table --index-name by-revenue --no-scan-index-forward --output json `
        --key-condition-expression 'period = :p' --expression-attribute-values (Write-Json 'values' @{ ':p' = @{ S = $period } })
    (($json -join '' | ConvertFrom-Json).Items | ForEach-Object { "$($_.sk.S -replace '^.*#')=$($_.revenue.N)/$($_.wins.N)" }) -join ' '
}
# An index is updated after the table, so a read right after a write may be old: try a few times.
function Wait-Ranking([string]$expected) {
    for ($try = 1; $try -le 10; $try++) {
        $ranking = Get-Ranking
        if ($ranking -ceq $expected) { Write-Host "index: $ranking (read $try)"; return }
        Start-Sleep -Milliseconds 500
    }
    throw "the index says '$ranking', expected '$expected'"
}

$pk = 'SITE#check#bidder'; $period = 'SITE#check#D#2026-01-31'
Remove-CheckTable   # in case an earlier run was interrupted
try {
    Invoke-Aws dynamodb create-table --cli-input-json (Write-Json 'table' @{
        TableName = $table; BillingMode = 'PAY_PER_REQUEST'
        AttributeDefinitions = @(
            @{ AttributeName = 'pk'; AttributeType = 'S' }, @{ AttributeName = 'sk'; AttributeType = 'S' },
            @{ AttributeName = 'period'; AttributeType = 'S' }, @{ AttributeName = 'revenue'; AttributeType = 'N' })
        KeySchema = @(@{ AttributeName = 'pk'; KeyType = 'HASH' }, @{ AttributeName = 'sk'; KeyType = 'RANGE' })
        GlobalSecondaryIndexes = @(@{
            IndexName = 'by-revenue'; Projection = @{ ProjectionType = 'ALL' }
            KeySchema = @(@{ AttributeName = 'period'; KeyType = 'HASH' }, @{ AttributeName = 'revenue'; KeyType = 'RANGE' }) })
    }) | Out-Null
    Invoke-Aws dynamodb wait table-exists --table-name $table

    function Add-Revenue([string]$bidder, [int]$revenue) {
        Invoke-Aws dynamodb update-item --table-name $table `
            --key (Write-Json 'key' @{ pk = @{ S = $pk }; sk = @{ S = "D#2026-01-31#$bidder" } }) `
            --update-expression 'ADD revenue :r, wins :one SET period = :p' `
            --expression-attribute-values (Write-Json 'add' @{ ':r' = @{ N = "$revenue" }; ':one' = @{ N = '1' }; ':p' = @{ S = $period } }) | Out-Null
    }
    Add-Revenue 'rubicon' 300
    Add-Revenue 'appnexus' 200
    Wait-Ranking 'rubicon=300/1 appnexus=200/1'
    Add-Revenue 'appnexus' 100
    Add-Revenue 'appnexus' 100
    Wait-Ranking 'appnexus=400/3 rubicon=300/1'
} finally {
    Remove-CheckTable
    Remove-Item $tmp -Recurse
}
Write-Host 'OK: ADD moved the row inside the index, with no old copy left. Table deleted.'
