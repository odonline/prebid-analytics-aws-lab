# Lesson 01 - AWS Emulator in Docker + AWS CLI

Goal: run a local AWS API emulator in Docker so the rest of the lab (S3, DynamoDB, API, CDK) works with no real AWS account.

Source of truth: [AWS Emulator user guide - Docker](https://docs.aws.amazon.com/emulator/latest/userguide/getting-started-docker.html).

## Prerequisites

| Tool | Version used |
|------|--------------|
| Windows | 10 Pro |
| Docker | 29.1.3 |
| AWS CLI | 2.44.8 |
| Shell | PowerShell |

## Step 1 - Create the Dockerfile

AWS does not publish a prebuilt image. You build it locally from `emulator/Dockerfile`:

```dockerfile
FROM public.ecr.aws/amazonlinux/amazonlinux:2023-minimal
RUN curl -fsSL "https://downloads.aws.com/aws-emulator/packages/aws-emulator/LTS/latest/aws-emulator-$(uname -m).rpm" \
      -o /tmp/aws-emulator.rpm \
    && rpm -i /tmp/aws-emulator.rpm && rm /tmp/aws-emulator.rpm \
    && mkdir -p /home/emulator && chown 1000 /home/emulator
USER 1000
ENV HOME=/home/emulator EMULATOR_BIND_ADDRESS=0.0.0.0
ENTRYPOINT ["aws-emulator"]
```

Why each part:
- `amazonlinux:2023-minimal`: the base the emulator RPM targets.
- `$(uname -m)`: picks the x86_64 or aarch64 RPM, so the same file works on Intel and Arm.
- `USER 1000` and `HOME=/home/emulator`: run as non-root, with a writable home for emulator state.
- `EMULATOR_BIND_ADDRESS=0.0.0.0`: inside the container the emulator must listen on all addresses, or Docker cannot forward the port.
- `ENTRYPOINT`: the port is passed later as `-p` on `docker run`.

Common mistake: the first draft used `ADD <url>` fixed to x86_64, `EXPOSE 9297` and `-b 0.0.0.0`. The official guide uses the form above instead.

## Step 2 - Build the image

From the repo root:

```powershell
docker build -t aws-emulator emulator
```

Check: `docker images aws-emulator` lists the image.

## Step 3 - Create the shared directory

The emulator writes its credentials and CA certificate to a folder mounted from your machine:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.aws\emulator"
```

## Step 4 - Run the container

Use a separate terminal; it stays in the foreground.

```powershell
$port = 9297
docker run --rm --memory=2g --memory-swap=2g `
  -p "127.0.0.1:${port}:${port}" `
  -v "$env:USERPROFILE\.aws\emulator:/home/emulator/.aws/emulator" `
  aws-emulator -p $port
```

Why each flag:
- `--rm`: remove the container on exit.
- `--memory=2g --memory-swap=2g`: cap at 2 GiB with no swap (exit code 137 if exceeded).
- `-p 127.0.0.1:9297:9297`: publish on localhost only. A bare `-p 9297:9297` exposes the emulator to your whole network.
- `-v ...`: share credentials and CA cert with the host.
- `aws-emulator -p $port`: use the same port on host, container and emulator.

Rules: do not use `-p 0`. Stop with Ctrl+C. Emulated resources live in memory and are lost on stop.

### Startup output you should see

The container prints JSON log lines. The ones that matter:

```text
"aws-emulator emulator starting"
"request authentication enabled"  credentials_file=/home/emulator/.aws/emulator/9297/emulator_credentials
"emulator server information"     endpoint_url=https://127.0.0.1:9297
                                  health_check_url=https://127.0.0.1:9297/__admin/health
                                  config_file=.../9297/config  ca_file=.../9297/ca.pem
                                  java_truststore_file=.../9297/truststore.p12
WARN: the emulator listens on 0.0.0.0 ... expected in a container
```

- The `0.0.0.0` WARN is expected in a container. Safety comes from publishing on `127.0.0.1` in `docker run`.
- Telemetry is on by default. Opt out with `EMULATOR_TELEMETRY=off` or `[telemetry] enabled = false` in `config.toml`.
- On every start it generates new credentials and a new CA certificate in `%USERPROFILE%\.aws\emulator\9297\`.

## Step 5 - Point the AWS CLI at the emulator

Source: [point-sdk-to-emulator](https://docs.aws.amazon.com/emulator/latest/userguide/point-sdk-to-emulator.html). Run this in a second PowerShell terminal (the first is busy running the container):

```powershell
$env:AWS_ENDPOINT_URL = "https://127.0.0.1:9297"
$env:AWS_SHARED_CREDENTIALS_FILE = "$env:USERPROFILE\.aws\emulator\9297\emulator_credentials"
$env:AWS_CONFIG_FILE = "$env:USERPROFILE\.aws\emulator\9297\config"
$env:AWS_CA_BUNDLE = "$env:USERPROFILE\.aws\emulator\9297\ca.pem"
$env:AWS_EC2_METADATA_DISABLED = "true"
$env:AWS_DISABLE_HOST_PREFIX_INJECTION = "true"
$env:AWS_REGION = "us-east-1"
$env:AWS_DEFAULT_REGION = "us-east-1"
```

Remove variables that could send real credentials:

```powershell
Remove-Item Env:AWS_ACCESS_KEY_ID, Env:AWS_SECRET_ACCESS_KEY, Env:AWS_SESSION_TOKEN, Env:AWS_PROFILE -ErrorAction SilentlyContinue
```

Why:
- `AWS_ENDPOINT_URL`: sends every CLI call to the emulator instead of real AWS.
- `AWS_SHARED_CREDENTIALS_FILE`: the emulator generates the keys, so no real keys are needed.
- `AWS_CONFIG_FILE`: replaces your own AWS config in this shell. The emulator rewrites it on each start, so do not add your own settings to it.
- `AWS_CA_BUNDLE`: AWS CLI v2 trusts the emulator's self-signed certificate through this.
- `AWS_EC2_METADATA_DISABLED`: stops the CLI probing the EC2 metadata service.
- `AWS_DISABLE_HOST_PREFIX_INJECTION`: avoids host-prefix URLs the emulator does not serve. It breaks some operations on real AWS, so set it only in this shell.
- `AWS_REGION` / `AWS_DEFAULT_REGION`: use one Region for every request.

Notes:
- The variables only live in this terminal. Repeat them in each new one.
- A container restart creates new credentials and CA. The paths keep working, but any copied certificate must be redone.
- The Node AWS SDK v3 needs `NODE_EXTRA_CA_CERTS` pointing to `ca.pem` (relevant from lesson 03).

Optional health check (in PowerShell type `curl.exe`, not `curl`):

```powershell
curl.exe --cacert "$env:USERPROFILE\.aws\emulator\9297\ca.pem" https://127.0.0.1:9297/__admin/health
```

Expected: HTTP 200, body `ok`.

## Step 6 - Verify

```powershell
aws sts get-caller-identity
```

Expected per the guide: `Account` is `000000000000` and `Arn` is `arn:aws:iam::000000000000:user/emulator`. If you see your own account ID, requests are going to real AWS: stop and recheck Step 5.

Real output from the lab run:

```json
{
    "UserId": "AIDAH5I7GEMO7ADXNFAZU",
    "Account": "000000000000",
    "Arn": "arn:aws:iam::000000000000:user/emulator"
}
```

`UserId` is generated by the emulator and may differ on your run.

## Shortcut scripts

The commands in Steps 3-5 are saved as scripts so you do not retype them:

- [emulator/run.ps1](../../emulator/run.ps1): creates the shared directory and starts the container.
- [emulator/env.ps1](../../emulator/env.ps1): sets the `AWS_*` variables (plus `NODE_EXTRA_CA_CERTS` for lesson 03). Use it dot-sourced so the variables stay in your session:

```powershell
. .\emulator\env.ps1
aws sts get-caller-identity
```

## Architecture records

- Decision: [ADR 0001 - local AWS emulator in Docker](../adr/0001-local-aws-emulator-in-docker.md)
- Diagrams: [C4 step 1](../c4/01-emulator.md)

## Cleanup

```powershell
docker image rm aws-emulator
Remove-Item -Recurse -Force "$env:USERPROFILE\.aws\emulator"
```

## Notes

- The RPM comes from `downloads.aws.com`, which is not an `amazonaws.com` host. It is the host named in the official guide.
- ADR and C4 update for this step: pending (see CLAUDE.md plan).
