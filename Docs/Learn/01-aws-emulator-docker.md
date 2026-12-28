# Lesson 01 - AWS Emulator in Docker + AWS CLI

Goal: run a local AWS API emulator in Docker so the rest of the lab (S3, DynamoDB, API, CDK) works with no real AWS account.

Sources (official AWS Emulator user guide):
- [Getting started with Docker](https://docs.aws.amazon.com/emulator/latest/userguide/getting-started-docker.html): image build, `docker run`, port, memory limit, "the image is not published".
- [Point the SDK at the emulator](https://docs.aws.amazon.com/emulator/latest/userguide/point-sdk-to-emulator.html): the `AWS_*` variables, `NODE_EXTRA_CA_CERTS`, S3 Control not reachable.

## Prerequisites

- [Lesson 00](00-prerequisites.md) done: Docker, Node, Git and AWS CLI installed.
- The Docker engine is running (`docker info` answers without error).
- You have the repo and your terminal is at its root (see lesson 00, Step 3).
- Internet access: the image build downloads the emulator package.
- Two PowerShell terminals: one runs the container, the other runs the AWS CLI.

| Tool | Version used |
|------|--------------|
| Windows | 10 Pro |
| AWS Emulator | LTS, `latest` at build time (the version is not pinned; the startup log shows what you got, and a later build may behave differently) |
| Docker | 29.1.3 |
| AWS CLI | 2.44.8 |
| Shell | PowerShell |

## Step 1 - Create the Dockerfile

AWS does not publish a prebuilt image, so you build it locally from `emulator/Dockerfile` (already in the repo):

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
- `curl -fsSL`: `-f` fails on HTTP errors, `-s` silent, `-S` still shows errors, `-L` follows redirects.
- `$(uname -m)`: picks the x86_64 or aarch64 RPM, so the same file works on Intel and Arm.
- `rpm -i ... && rm`: installs the package, then deletes the file to keep the image small.
- `mkdir -p /home/emulator && chown 1000`: creates a home directory the non-root user can write to.
- `USER 1000` and `HOME=/home/emulator`: run as non-root, with a writable home for emulator state.
- `EMULATOR_BIND_ADDRESS=0.0.0.0`: inside the container the emulator must listen on all addresses, or Docker cannot forward the port.
- `ENTRYPOINT`: the port is passed later as `-p` on `docker run`.

This matches the Dockerfile in the official guide (bind address through `EMULATOR_BIND_ADDRESS`, architecture picked with `uname -m`, no `EXPOSE`; the port is published in `docker run`).

## Step 2 - Build the image

From the repo root:

```powershell
docker build -t aws-emulator emulator
```

Expected: the build ends without errors and `docker images aws-emulator` lists an image named `aws-emulator`. Output varies by Docker version and cache.

## Step 3 - Create the shared directory

The emulator writes its credentials and CA certificate to a folder mounted from your machine:

```powershell
New-Item -ItemType Directory -Force "$env:USERPROFILE\.aws\emulator"
```

## Step 4 - Run the container

Use the first terminal; it stays in the foreground. The command is saved in [emulator/run.ps1](../../emulator/run.ps1) (it also does Step 3), and this is what it runs:

```powershell
$port = 9297
docker run --rm --memory=2g --memory-swap=2g `
  -p "127.0.0.1:${port}:${port}" `
  -v "$env:USERPROFILE\.aws\emulator:/home/emulator/.aws/emulator" `
  aws-emulator -p $port
```

From the repo root you can run the saved script instead of pasting the block:

```powershell
.\emulator\run.ps1
```

Why each flag:
- `--rm`: remove the container on exit.
- `--memory=2g --memory-swap=2g`: cap at 2 GiB with no swap. The guide says exceeding it kills the container (exit code 137).
- `-p 127.0.0.1:9297:9297`: publish on localhost only. A bare `-p 9297:9297` exposes the emulator to your whole network.
- `-v ...`: share credentials and CA cert with the host.
- `aws-emulator -p $port`: use the same port on host, container and emulator. Do not use `-p 0`.

Stop with Ctrl+C. Emulated resources live in memory and are lost on stop.

### What startup should look like

The container prints JSON log lines. You should see, in this order:

- `aws-emulator emulator starting`
- `request authentication enabled`, with the path of `emulator_credentials`
- `emulator server information`, with `endpoint_url` (`https://127.0.0.1:9297`), `health_check_url`, `config_file`, `ca_file` and `java_truststore_file`
- a `WARN` that the emulator listens on `0.0.0.0`

Notes:
- The `0.0.0.0` WARN is expected in a container. Safety comes from publishing on `127.0.0.1` in `docker run`.
- A telemetry notice is printed: usage and error telemetry is on by default. Opt out with `EMULATOR_TELEMETRY=off` or `[telemetry] enabled = false` in `config.toml` (both named in that startup message).
- On every start it generates new credentials and a new CA certificate in `%USERPROFILE%\.aws\emulator\9297\`.

## Step 5 - Point the AWS CLI at the emulator

Wait until the first terminal shows the startup lines above (`ca_file` printed); the credentials and certificate must exist before the CLI can use them. Then open the second terminal and `cd` to the repo root (the script path below is relative).

Warning: do not run any `aws` command in this terminal before `env.ps1`, or the CLI will use your real AWS credentials. The commands are saved in [emulator/env.ps1](../../emulator/env.ps1), and this is what it sets:

```powershell
$env:AWS_ENDPOINT_URL = "https://127.0.0.1:9297"
$env:AWS_SHARED_CREDENTIALS_FILE = "$env:USERPROFILE\.aws\emulator\9297\emulator_credentials"
$env:AWS_CONFIG_FILE = "$env:USERPROFILE\.aws\emulator\9297\config"
$env:AWS_CA_BUNDLE = "$env:USERPROFILE\.aws\emulator\9297\ca.pem"
$env:NODE_EXTRA_CA_CERTS = "$env:USERPROFILE\.aws\emulator\9297\ca.pem"
$env:AWS_EC2_METADATA_DISABLED = "true"
$env:AWS_DISABLE_HOST_PREFIX_INJECTION = "true"
$env:AWS_REGION = "us-east-1"
$env:AWS_DEFAULT_REGION = "us-east-1"
Remove-Item Env:AWS_ACCESS_KEY_ID, Env:AWS_SECRET_ACCESS_KEY, Env:AWS_SESSION_TOKEN, Env:AWS_PROFILE -ErrorAction SilentlyContinue
```

Run it dot-sourced so the variables stay in your session:

```powershell
. .\emulator\env.ps1
```

Why:
- `AWS_ENDPOINT_URL`: sends every CLI call to the emulator instead of real AWS.
- `AWS_SHARED_CREDENTIALS_FILE`: the emulator generates the keys, so no real keys are needed.
- `AWS_CONFIG_FILE`: replaces your own AWS config in this shell. The emulator rewrites it on each start, so do not add your own settings to it.
- `AWS_CA_BUNDLE`: AWS CLI v2 trusts the emulator's self-signed certificate through this.
- `NODE_EXTRA_CA_CERTS`: the AWS SDK for JavaScript v3 (Node.js) does not read `AWS_CA_BUNDLE`, so it needs this. We use it from lesson 03.
- `AWS_EC2_METADATA_DISABLED`: stops the CLI probing the EC2 metadata service.
- `AWS_DISABLE_HOST_PREFIX_INJECTION`: avoids host-prefix URLs the emulator does not serve. It breaks some operations on real AWS, so set it only in this shell.
- `AWS_REGION` / `AWS_DEFAULT_REGION`: use one Region for every request.
- `Remove-Item Env:AWS_...`: removes variables that could send real credentials.

Notes:
- The variables only live in this terminal. Repeat the script in each new one.
- A container restart creates new credentials and CA. The paths keep working, but any copied certificate must be redone.
- The guide says S3 Control requests cannot reach the emulator.

Optional health check (in PowerShell type `curl.exe`, not `curl`):

```powershell
curl.exe -i --cacert "$env:USERPROFILE\.aws\emulator\9297\ca.pem" https://127.0.0.1:9297/__admin/health
```

Expected: `HTTP/... 200` and body `ok`. The URL appears in the startup log (`health_check_url`); the response is as documented in the official guide and was not captured here.

## Step 6 - Verify

```powershell
aws sts get-caller-identity
```

Expected: JSON with `Account` equal to `000000000000` and `Arn` equal to `arn:aws:iam::000000000000:user/emulator`. `UserId` is generated by the emulator and differs per run. The account and `Arn` are the values documented in [Point the SDK at the emulator](https://docs.aws.amazon.com/emulator/latest/userguide/point-sdk-to-emulator.html).

If you see your own account ID, requests are going to real AWS: stop and recheck Step 5.

## Done when

- The container is running and shows the startup lines above.
- `aws sts get-caller-identity` returns account `000000000000`.

## Troubleshooting

| Symptom | Likely cause | Check |
|---------|--------------|-------|
| `docker build` or `docker run` cannot connect to the engine | Docker is not running | Start Docker Desktop, then `docker info` |
| Build fails at the `curl` line | No internet, or the package URL changed | Open the URL in a browser; compare with the [official guide](https://docs.aws.amazon.com/emulator/latest/userguide/getting-started-docker.html) |
| Container does not start, port in use | Another program uses 9297 | `netstat -ano \| findstr 9297` |
| `.ps1` script is blocked | PowerShell execution policy | `Get-ExecutionPolicy`; allow local scripts for your user: `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`. Or paste the commands by hand |
| `aws` cannot connect or reports a certificate error | Emulator not running, or `AWS_CA_BUNDLE` points to a missing file | `docker ps`; `Test-Path $env:AWS_CA_BUNDLE`; rerun `. .\emulator\env.ps1` |
| `aws` shows your real account | Variables not set in this terminal | `Get-ChildItem Env:AWS_*`; rerun `. .\emulator\env.ps1` |
| `Unable to find image 'aws-emulator'` | `run.ps1` run before the build | Do Step 2 (`docker build`), then run again |
| Build or run fails with platform errors | Docker Desktop is using Windows containers | `docker info --format '{{.OSType}}'` must print `linux`; if not, switch Docker Desktop to Linux containers |
| Container runs but `ca.pem` is missing | The volume was not mounted or is not writable | `Get-ChildItem $env:USERPROFILE\.aws\emulator\9297`; check the `-v` path in `run.ps1` and that Docker Desktop can share your user folder |
| Container exits with code 137 | Memory limit (2 GiB) exceeded | Raise `--memory` and `--memory-swap` in `run.ps1` |
| Credentials stopped working after a restart | New credentials generated on each start | Restart the CLI terminal or rerun `. .\emulator\env.ps1` |

## Architecture records

- Decision: [ADR 0001 - local AWS emulator in Docker](../adr/0001-local-aws-emulator-in-docker.md)
- Diagrams: [C4 step 1](../c4/01-emulator.md)

## Cleanup and reset

1. Stop the container: Ctrl+C in the first terminal (per the official guide, the emulator deletes its files in `.aws\emulator\9297` and Docker removes the container).
2. Clear the variables in the second terminal, or just close it:

   ```powershell
   Remove-Item Env:AWS_ENDPOINT_URL, Env:AWS_SHARED_CREDENTIALS_FILE, Env:AWS_CONFIG_FILE, Env:AWS_CA_BUNDLE, Env:NODE_EXTRA_CA_CERTS, Env:AWS_EC2_METADATA_DISABLED, Env:AWS_DISABLE_HOST_PREFIX_INJECTION, Env:AWS_REGION, Env:AWS_DEFAULT_REGION -ErrorAction SilentlyContinue
   ```

   `env.ps1` also removes `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_SESSION_TOKEN` and `AWS_PROFILE` from that session, and this cleanup does not restore them. Close the terminal to get your original variables back.

3. Remove the image (optional): `docker image rm aws-emulator`
4. Remove the shared directory (optional, do it after step 2 so no variable points to it): `Remove-Item -Recurse -Force "$env:USERPROFILE\.aws\emulator"`

To reset the emulator state, stop it (Ctrl+C) and run [emulator/run.ps1](../../emulator/run.ps1) again.

## Notes

- The RPM comes from `downloads.aws.com`, which is not an `amazonaws.com` host. It is the host named in the official guide.

Next: [Lesson 02](02-s3-dynamodb-tenant-model.md), S3 and DynamoDB with a per-tenant data model.
