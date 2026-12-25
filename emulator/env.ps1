# Points the AWS CLI at the local emulator in THIS terminal only.
# Dot-source it so the variables stay in your session: . .\emulator\env.ps1
# Source: https://docs.aws.amazon.com/emulator/latest/userguide/point-sdk-to-emulator.html
$port = 9297
$dir = "$env:USERPROFILE\.aws\emulator\$port"
$env:AWS_ENDPOINT_URL = "https://127.0.0.1:$port"
$env:AWS_SHARED_CREDENTIALS_FILE = "$dir\emulator_credentials"
$env:AWS_CONFIG_FILE = "$dir\config"
$env:AWS_CA_BUNDLE = "$dir\ca.pem"
$env:NODE_EXTRA_CA_CERTS = "$dir\ca.pem"   # needed by the Node AWS SDK v3 (lesson 03)
$env:AWS_EC2_METADATA_DISABLED = "true"
$env:AWS_DISABLE_HOST_PREFIX_INJECTION = "true"
$env:AWS_REGION = "us-east-1"
$env:AWS_DEFAULT_REGION = "us-east-1"
# Make sure no real credentials leak into emulator calls.
Remove-Item Env:AWS_ACCESS_KEY_ID, Env:AWS_SECRET_ACCESS_KEY, Env:AWS_SESSION_TOKEN, Env:AWS_PROFILE -ErrorAction SilentlyContinue
