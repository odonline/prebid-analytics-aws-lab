# Step 2 reset: deletes the three lab resources (and their data) from the emulator.
# Run from the repo root with the emulator running:  .\scripts\step02-delete-resources.ps1
. "$PSScriptRoot\lab-common.ps1"

foreach ($name in $SitesTable, $MetricsTable) {
    if (Test-Table $name) {
        Invoke-Aws dynamodb delete-table --table-name $name | Out-Null
        Invoke-Aws dynamodb wait table-not-exists --table-name $name
        Write-Host "table $name deleted"
    } else {
        Write-Host "table $name not found"
    }
}

if (Test-Bucket $RawBucket) {
    # A bucket must be empty before it can be deleted.
    Invoke-Aws s3 rm "s3://$RawBucket" --recursive | Out-Null
    Invoke-Aws s3api delete-bucket --bucket $RawBucket | Out-Null
    Write-Host "bucket $RawBucket deleted"
} else {
    Write-Host "bucket $RawBucket not found"
}
