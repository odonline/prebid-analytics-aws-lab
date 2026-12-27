# Step 2 (B4): runs the read patterns of lesson 02, B1.6, and compares each result with seed-output/.
# Read only: it never writes to the emulator. AP2, the write pattern, is in step02-double-count.ps1.
# Run from the repo root after step02-seed-load.ps1:
#   .\scripts\step02-access-patterns.ps1
[CmdletBinding()]
param()

. "$PSScriptRoot\lab-common.ps1"

$out = Join-Path (Split-Path $PSScriptRoot) 'seed-output'
if (-not (Test-Path "$out\manifest.json")) { throw 'seed-output is missing. Generate and load the seed first (lesson 02, B3).' }
$tmp = "$out\access-patterns"
if (Test-Path $tmp) { Remove-Item $tmp -Recurse }
New-Item -ItemType Directory $tmp | Out-Null

$script:checks = 0; $script:failures = 0; $script:notRun = 0
function Assert-Check([string]$name, [bool]$ok, [string]$detail = '') {
    $script:checks++
    if (-not $ok) { $script:failures++ }
    Write-Host "$(if ($ok) { 'PASS' } else { 'FAIL' })  $name$(if ($detail) { " - $detail" })"
}

# ---------- Expected rows, from the files ----------
# Each period of the sort key (one hour or one day) is a bucket. The expected rows of a range are the
# buckets of an explicit list of hours or days, not the text comparison that the query itself uses.
$manifest = Get-Content "$out\manifest.json" -Raw | ConvertFrom-Json
$now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
$buckets = [Collections.Hashtable]::new()   # @{} would ignore upper and lower case
foreach ($line in [IO.File]::ReadAllLines("$out\metrics.jsonl")) {
    $row = $line | ConvertFrom-Json
    $prefix, $period, $null = $row.sk.S -split '#', 3
    $key = "$($row.pk.S)|$prefix#$period"
    if (-not $buckets.ContainsKey($key)) { $buckets[$key] = [Collections.ArrayList]::new() }
    [void]$buckets[$key].Add($row)
}
# Rows that expire at or before $aliveAt are left out, as the query filter does.
function Get-Expected([string]$pk, [string[]]$periods, [long]$aliveAt = 0) {
    foreach ($p in $periods) {
        foreach ($row in $buckets["$pk|$p"]) { if (-not $row.expiresAt -or [long]$row.expiresAt.N -gt $aliveAt) { $row } }
    }
}

# One text per row with every attribute, so two sets of rows can be compared.
function ConvertTo-Text($row) {
    ($row.PSObject.Properties | Sort-Object Name | ForEach-Object { "$($_.Name)=$($_.Value.N)$($_.Value.S)" }) -join '|'
}
function Test-SameRows($expected, $actual) {
    $e = @($expected | ForEach-Object { ConvertTo-Text $_ } | Sort-Object)
    $a = @($actual | ForEach-Object { ConvertTo-Text $_ } | Sort-Object)
    $e.Count -gt 0 -and ($e -join "`n") -ceq ($a -join "`n")   # an empty result proves nothing
}
function Get-Sum($rows, [string]$counter) {
    $sum = 0L
    foreach ($row in $rows) { if ($row.$counter) { $sum += [long]$row.$counter.N } }
    $sum
}

# ---------- Queries ----------
# JSON goes through files: PowerShell breaks the quotes of inline JSON.
function Write-Json([string]$name, $value) {
    [IO.File]::WriteAllText("$tmp\$name.json", ($value | ConvertTo-Json -Depth 10))   # UTF-8 without BOM
    "file://$("$tmp\$name.json" -replace '\\', '/')"
}
# One range of one partition key. $to is exclusive: no sort key is equal to a period without a value.
function Invoke-RangeQuery([string]$pk, [string]$from, [string]$to, [long]$aliveAt = 0, [string[]]$extra = @()) {
    $values = @{ ':pk' = @{ S = $pk }; ':from' = @{ S = $from }; ':to' = @{ S = $to } }
    $filter = @()
    if ($aliveAt) {
        $values[':now'] = @{ N = "$aliveAt" }
        $filter = '--filter-expression', 'expiresAt > :now'
    }
    $json = Invoke-Aws dynamodb query --table-name $MetricsTable --output json `
        --key-condition-expression 'pk = :pk AND sk BETWEEN :from AND :to' `
        --expression-attribute-values (Write-Json 'values' $values) @filter @extra
    $json -join '' | ConvertFrom-Json
}
function Get-DayAfter([string]$day) { [datetime]::ParseExact($day, 'yyyy-MM-dd', [cultureinfo]::InvariantCulture).AddDays(1).ToString('yyyy-MM-dd') }
# AP4: whole calendar days of the site.
function Get-DailyRows([string]$pk, [string[]]$days) {
    (Invoke-RangeQuery $pk "D#$($days[0])" "D#$(Get-DayAfter $days[-1])").Items
}

$site, $siteIndia, $siteNoRenders = $manifest.sites
if (-not $siteNoRenders) { throw 'this check needs the three sites of the default seed' }
$sitePk = "SITE#$($site.siteId)"
$days = @($site.fullLocalDays)
$dayPeriods = @($days | ForEach-Object { "D#$_" })
Write-Host "site: $($site.name) ($($site.timeZone)), full local days: $($days -join ', ')"

# ---------- AP1: is this apiKey valid for this site? ----------
function Get-Sha256([string]$text) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { -join ($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($text)) | ForEach-Object { $_.ToString('x2') }) } finally { $sha.Dispose() }
}
function Get-Site([string]$siteId) {
    $key = Write-Json 'key' @{ pk = @{ S = "SITE#$siteId" }; sk = @{ S = 'META' } }
    $json = (Invoke-Aws dynamodb get-item --table-name $SitesTable --key $key --output json) -join ''
    if ($json) { ($json | ConvertFrom-Json).Item }   # no output when the item does not exist
}
function Test-ApiKey($item, [string]$apiKey) {
    $null -ne $item -and $item.status.S -ceq 'active' -and $item.apiKeyHash.S -ceq (Get-Sha256 $apiKey)
}
$item = Get-Site $site.siteId
Assert-Check 'AP1 the key of the site is accepted' (Test-ApiKey $item $site.apiKey)
Assert-Check 'AP1 the key of another site is refused' (-not (Test-ApiKey $item $siteIndia.apiKey))
Assert-Check 'AP1 an unknown site is refused' (-not (Test-ApiKey (Get-Site '00000000-0000-4000-8000-000000000000') $site.apiKey))
if ($item) { $item.status.S = 'paused' }   # in memory only: no site of the seed is inactive
Assert-Check 'AP1 an inactive site is refused' (-not (Test-ApiKey $item $site.apiKey))

# ---------- AP3: rolling window ----------
# The window ends at an hour that has rows, so a range that included its end would fail the check.
$pk = "$sitePk#bidder"
$hourFormat = "yyyy-MM-dd'T'HH"
$hours = @($buckets.Keys | Where-Object { $_.StartsWith("$pk|H#") } | ForEach-Object { $_.Substring($pk.Length + 3) } | Sort-Object)
$end = $hours[-1]
$endTime = [datetime]::ParseExact($end, $hourFormat, [cultureinfo]::InvariantCulture)
$window = @(24..1 | ForEach-Object { 'H#' + $endTime.AddHours(-$_).ToString($hourFormat) })
$expected = @(Get-Expected $pk $window $now)
if ($expected.Count -eq 0) { throw 'every hourly row of the window has expired: generate and load the seed again (lesson 02, B3)' }
$result = Invoke-RangeQuery $pk $window[0] "H#$end" $now
Assert-Check 'AP3 all bidders, 24 h, end hour left out' (Test-SameRows $expected $result.Items) "$($window[0]) to H#$end, $($result.Count) rows"

# The same window as if it were later: half of the hours have expired and TTL has not deleted them.
$expiries = @($expected | ForEach-Object { [long]$_.expiresAt.N } | Sort-Object -Unique)
if ($expiries.Count -lt 2) { throw 'only one hour of the window is left: generate and load the seed again (lesson 02, B3)' }
$later = $expiries[[math]::Floor(($expiries.Count - 1) / 2)]
$late = Invoke-RangeQuery $pk $window[0] "H#$end" $later
Assert-Check 'AP3 the filter hides expired rows' (Test-SameRows (Get-Expected $pk $window $later) $late.Items) "returned $($late.Count), read $($late.ScannedCount)"
Assert-Check 'AP3 filtered rows are still read' ($late.Count -lt $late.ScannedCount)

# The CLI follows the pages by itself. Here we do it by hand, as the API of step 3 must.
$rows = @(); $pages = 0; $next = @()
do {
    $page = Invoke-RangeQuery $pk $window[0] "H#$end" $now (@('--no-paginate', '--limit', '10') + $next)
    $rows += $page.Items; $pages++
    if ($page.LastEvaluatedKey) { $next = '--exclusive-start-key', (Write-Json 'next' $page.LastEvaluatedKey) }
} while ($page.LastEvaluatedKey)
Assert-Check 'AP3 following LastEvaluatedKey returns every row' ($pages -gt 1 -and (Test-SameRows $expected $rows)) "$pages pages of up to 10"

# ---------- AP4: whole calendar days ----------
$bidderRows = Get-DailyRows $pk $days
Assert-Check 'AP4 all bidders, full local days' (Test-SameRows (Get-Expected $pk $dayPeriods) $bidderRows) "$(@($bidderRows).Count) rows"
$globalRows = Get-DailyRows "$sitePk#global" $days
# Not auctions, sampling or size mismatches: bidder rows do not store them (B1.4).
$unequal = @('requests', 'responses', 'wins', 'revenue', 'renders', 'renderedWins', 'renderedRevenue' |
    Where-Object { (Get-Sum $bidderRows $_) -ne (Get-Sum $globalRows $_) })
Assert-Check 'AP4 the bidders add up to the site total' ((Get-Sum $globalRows 'requests') -gt 0 -and $unequal.Count -eq 0) ($unequal -join ', ')

# The other dimensions of a site have the same key shape. Ad unit codes contain '/' and '#'.
foreach ($dimension in 'adunit', 'size', 'renderSize', 'domain', 'mediaType') {
    $rows = @(Get-DailyRows "$sitePk#$dimension" $days)
    Assert-Check "AP4 $dimension" (Test-SameRows (Get-Expected "$sitePk#$dimension" $dayPeriods) $rows) "$($rows.Count) rows"
}

$indiaPk = "SITE#$($siteIndia.siteId)#global"
$indiaDays = @($siteIndia.fullLocalDays)
Assert-Check "AP4 local days of $($siteIndia.timeZone)" (Test-SameRows (Get-Expected $indiaPk @($indiaDays | ForEach-Object { "D#$_" })) (Get-DailyRows $indiaPk $indiaDays))
$noRenders = @(Get-DailyRows "SITE#$($siteNoRenders.siteId)#global" @($siteNoRenders.fullLocalDays))
Assert-Check 'AP4 renders switched off: the attribute is missing, not 0' ($noRenders.Count -gt 0 -and @($noRenders | Where-Object { $_.renders -or -not $_.wins }).Count -eq 0)

# "Top bidders": the query cannot sort by a counter, so the application adds up and sorts.
$bidderRows | Group-Object -CaseSensitive { ($_.sk.S -split '#', 3)[2] } | ForEach-Object {
    $sum = Get-Sum $_.Group 'renderedRevenue'
    [pscustomobject]@{ Bidder = $_.Name; RenderedWins = Get-Sum $_.Group 'renderedWins'; RenderedRevenue = $sum; USD = $sum / 100 / 1000 }
} | Sort-Object RenderedRevenue -Descending | Format-Table -AutoSize | Out-String | Write-Host

# ---------- AP10: performance by hour of the day ----------
# Node adds the rows up: Windows PowerShell does not know time zone names such as Europe/Madrid.
$range = $site.fullLocalDaysUtcHours
foreach ($dimension in 'global', 'bidder') {
    $result = Invoke-RangeQuery "$sitePk#$dimension" "H#$($range.from)" "H#$($range.to)" $now
    [IO.File]::WriteAllText("$tmp\hours.json", ($result | ConvertTo-Json -Depth 10))
    $text = & node "$PSScriptRoot\step02-hour-profile.mjs" "$tmp\hours.json" $out $site.siteId $dimension $now
    $same = $LASTEXITCODE -eq 0
    $text | Out-String | Write-Host
    Assert-Check "AP10 hour of the day, $dimension" $same "$($result.Count) hourly rows of $($days.Count) days"
}

# ---------- AP5: which bidders exist? ----------
$json = Invoke-Aws dynamodb query --table-name $SitesTable --output json `
    --key-condition-expression 'pk = :pk AND begins_with(sk, :prefix)' `
    --expression-attribute-values (Write-Json 'values' @{ ':pk' = @{ S = $sitePk }; ':prefix' = @{ S = 'DIM#bidder#' } })
$dimRows = ($json -join '' | ConvertFrom-Json).Items
$allDims = [IO.File]::ReadAllLines("$out\sites.jsonl") | ForEach-Object { $_ | ConvertFrom-Json }
$expectedDims = $allDims | Where-Object { $_.pk.S -ceq $sitePk -and ($_.sk.S -split '#', 3)[1] -ceq 'bidder' }
$bidders = @($dimRows | ForEach-Object { ($_.sk.S -split '#', 3)[2] })
Assert-Check 'AP5 bidders seen in the site' (Test-SameRows $expectedDims $dimRows) ($bidders -join ', ')

# ---------- AP6 and AP7: geos of one bidder, then of the whole site ----------
$geoRows = @()
foreach ($bidder in $bidders) {   # one query per bidder; an application would send them in parallel
    $geoPk = "$sitePk#bidderGeo#$bidder"
    $rows = @(Get-DailyRows $geoPk $days)
    Assert-Check "AP6 geos of $bidder" (Test-SameRows (Get-Expected $geoPk $dayPeriods) $rows) "$($rows.Count) rows"
    $geoRows += $rows
}
foreach ($dimension in 'bidderAdUnit', 'bidderDevice') {
    $rows = @(Get-DailyRows "$sitePk#$dimension#$($bidders[0])" $days)
    Assert-Check "AP6 $dimension of $($bidders[0])" (Test-SameRows (Get-Expected "$sitePk#$dimension#$($bidders[0])" $dayPeriods) $rows) "$($rows.Count) rows"
}
$unequal = @('requests', 'responses', 'wins', 'renderedRevenue' | Where-Object { (Get-Sum $geoRows $_) -ne (Get-Sum $globalRows $_) })
$geos = $geoRows | Group-Object -CaseSensitive { ($_.sk.S -split '#', 3)[2] } | ForEach-Object { "$($_.Name) $(Get-Sum $_.Group 'requests')" }
Assert-Check "AP7 geos of the site, $($bidders.Count) queries, add up to its total" ($geoRows.Count -gt 0 -and $unequal.Count -eq 0) "requests: $($geos -join ', ')"

# ---------- AP8: raw events of one hour ----------
# The busiest hour of the days that S3 still keeps. The hourly row of the site total lives longer than that.
$rawDays = [int](Invoke-Aws s3api get-bucket-lifecycle-configuration --bucket $RawBucket --query 'Rules[0].Expiration.Days' --output text)
$oldest = [DateTimeOffset]::UtcNow.AddDays(-$rawDays).ToString($hourFormat)
$globalPk = "$sitePk#global"
$busiest = $buckets.Keys | Where-Object { $_.StartsWith("$globalPk|H#") } | ForEach-Object { $buckets[$_][0] } |
    Where-Object { [string]::CompareOrdinal($_.sk.S, "H#$oldest") -gt 0 } |
    Sort-Object { [long]$_.samplingRateCount.N } -Descending | Select-Object -First 1
if ($busiest) {
    $hour = ($busiest.sk.S -split '#', 3)[1]
    $prefix = "raw/$($site.siteId)/$($hour -replace '[-T]', '/')/"
    $keys = @((Invoke-Aws s3api list-objects-v2 --bucket $RawBucket --prefix $prefix --query 'Contents[].Key' --output json) -join '' | ConvertFrom-Json | ForEach-Object { $_ })
    $expectedKeys = @(Get-ChildItem "$out\$($prefix -replace '/', '\')" -File | ForEach-Object { "$prefix$($_.Name)" })
    Assert-Check 'AP8 objects of one site and hour' (($keys | Sort-Object) -join ' ' -ceq (($expectedKeys | Sort-Object) -join ' ')) "$prefix, $($keys.Count) objects"
    Invoke-Aws s3 cp "s3://$RawBucket/$prefix" "$tmp\raw" --recursive --only-show-errors
    $events = @(Get-ChildItem "$tmp\raw" -File | ForEach-Object { [IO.File]::ReadAllLines($_.FullName) } | ForEach-Object { $_ | ConvertFrom-Json })
    $counted = [long](Invoke-RangeQuery $globalPk "H#$hour" "H#$hour#~").Items[0].samplingRateCount.N
    Assert-Check 'AP8 the raw events are as many as the hourly row counted' ($events.Count -eq $counted -and @($events | Where-Object { $_.clientId -cne $site.siteId }).Count -eq 0) "$($events.Count) events"
} else {
    $script:notRun += 2
    Write-Host "NOT RUN  AP8, 2 checks: S3 keeps $rawDays days and every hour of the seed is older"
}

# ---------- AP9: CPM distribution ----------
$cpmPk = "$sitePk#bidderCpm#$($bidders[0])"
$cpmRows = @(Get-DailyRows $cpmPk $days)
Assert-Check "AP9 CPM distribution of $($bidders[0])" (Test-SameRows (Get-Expected $cpmPk $dayPeriods) $cpmRows) "$($cpmRows.Count) rows"
$ranges = @($cpmRows | ForEach-Object { $_.PSObject.Properties.Name } | Where-Object { $_ -cmatch '^b\d{4}$' } | Sort-Object -Unique)
$inRanges = 0L
foreach ($range in $ranges) { $inRanges += Get-Sum $cpmRows $range }
Assert-Check 'AP9 the price ranges add up to the responses' ($inRanges -gt 0 -and $inRanges -eq (Get-Sum $cpmRows 'responses')) "$inRanges bids in $($ranges.Count) ranges"

Remove-Item $tmp -Recurse
Write-Host "$script:checks checks, $script:failures failed$(if ($script:notRun) { ", $script:notRun NOT RUN" })"
if ($script:failures) { throw 'an access pattern did not return what the seed holds' }
