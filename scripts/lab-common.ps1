# Shared by the step 2 resource scripts: resource names, emulator guard and AWS CLI wrapper.
# Dot-source it, do not run it: . "$PSScriptRoot\lab-common.ps1"

$ErrorActionPreference = 'Stop'

$SitesTable = 'prebid-lab-sites'
$MetricsTable = 'prebid-lab-metrics'
$RawBucket = 'prebid-lab-raw-events'

# Point this terminal at the emulator (also removes AWS_PROFILE and access keys).
. "$PSScriptRoot\..\emulator\env.ps1"

# Service-specific endpoint variables would override AWS_ENDPOINT_URL, and the account check
# below (which calls STS) would not notice.
foreach ($name in 'AWS_ENDPOINT_URL_DYNAMODB', 'AWS_ENDPOINT_URL_S3') {
    if (Test-Path "Env:$name") { throw "Stop: $name is set. Remove it: Remove-Item Env:$name" }
}

# Runs the AWS CLI and stops the script on any error.
function Invoke-Aws {
    $out = & aws @args
    if ($LASTEXITCODE -ne 0) { throw "aws $($args[0]) $($args[1]) failed (exit $LASTEXITCODE)" }
    $out
}

$account = Invoke-Aws sts get-caller-identity --query Account --output text
if ($account -ne '000000000000') {
    throw "Stop: account is '$account', not the emulator (000000000000)."
}

function Test-Table([string]$name) {
    $names = (Invoke-Aws dynamodb list-tables --query TableNames --output json) -join '' | ConvertFrom-Json
    @($names) -contains $name
}

function Test-Bucket([string]$name) {
    $names = (Invoke-Aws s3api list-buckets --query 'Buckets[].Name' --output json) -join '' | ConvertFrom-Json
    @($names) -contains $name
}
