# Step 2 (B3): sends one BatchWriteItem request and resends what DynamoDB leaves unprocessed.
# Dot-source it. $Send receives the request JSON and returns the response JSON, so tests can fake it.
function Send-Batch([string]$RequestJson, [scriptblock]$Send, [int]$MaxRetries = 6, [int]$BaseDelayMs = 100) {
    for ($try = 0; ; $try++) {
        $response = (& $Send $RequestJson) -join '' | ConvertFrom-Json
        $pending = $response.UnprocessedItems
        if ($null -eq $pending -or @($pending.PSObject.Properties).Count -eq 0) { return }
        if ($try -ge $MaxRetries) { throw "items still unprocessed after $MaxRetries retries" }
        # Default depth is 2 and would cut the DynamoDB JSON.
        $RequestJson = $pending | ConvertTo-Json -Depth 20 -Compress
        # Exponential backoff with jitter: 100, 200, 400 ms... plus up to 50 % at random.
        $delay = $BaseDelayMs * [math]::Pow(2, $try)
        Start-Sleep -Milliseconds ([int]($delay + (Get-Random -Minimum 0.0 -Maximum ($delay / 2 + 0.001))))
    }
}
