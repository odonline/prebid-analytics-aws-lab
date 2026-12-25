# Starts the AWS emulator container in the foreground (Ctrl+C to stop).
# Run from the repo root: .\emulator\run.ps1
# Source: https://docs.aws.amazon.com/emulator/latest/userguide/getting-started-docker.html
$port = 9297
New-Item -ItemType Directory -Force "$env:USERPROFILE\.aws\emulator" | Out-Null
docker run --rm --memory=2g --memory-swap=2g `
  -p "127.0.0.1:${port}:${port}" `
  -v "$env:USERPROFILE\.aws\emulator:/home/emulator/.aws/emulator" `
  aws-emulator -p $port
