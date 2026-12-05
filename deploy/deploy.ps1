# ============================================================
# FreshShield one-shot AWS deployment
#
# Prereqs: aws configure (IAM user with DynamoDB/IoT/EC2/SSM perms)
# Usage:   powershell -ExecutionPolicy Bypass -File deploy\deploy.ps1
# Options: -Region ap-south-1  -InstanceType t3.small
#
# What it does:
#   1. Creates the 7 DynamoDB tables (pay-per-request)
#   2. Creates an IoT Core Thing + X.509 certs + policy, gets the
#      MQTT endpoint (backend subscribes to freshshield/telemetry/#)
#   3. Launches one Ubuntu EC2 instance (nginx + Node + Python)
#   4. Builds the frontend, uploads everything, starts services
#   5. Seeds the admin user and prints the live URL
# ============================================================
param(
  [string]$Region = 'ap-south-1',
  [string]$InstanceType = 't3.small',
  [string]$TablePrefix = 'FreshShield'
)
$ErrorActionPreference = 'Continue'  # aws cli writes progress to stderr; critical steps use explicit checks
$DeployDir = $PSScriptRoot
$RootDir = Split-Path $DeployDir -Parent
$CertDir = Join-Path $DeployDir 'certs'
$KeyFile = Join-Path $DeployDir 'freshshield-key.pem'

function Say($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Die($msg) { Write-Host "FATAL: $msg" -ForegroundColor Red; exit 1 }

# ---------- 0. credentials check ----------
Say "Checking AWS credentials"
$ident = aws sts get-caller-identity --output json 2>$null | ConvertFrom-Json
if (-not $ident) { Die "No AWS credentials. Run: aws configure" }
$Account = $ident.Account
Write-Host "    Account: $Account  ($($ident.Arn))"

# ---------- 1. DynamoDB tables ----------
Say "Creating DynamoDB tables ($TablePrefix-*)"
$env:AWS_REGION = $Region; $env:TABLE_PREFIX = $TablePrefix; $env:USE_LOCAL_DB = '0'
Push-Location (Join-Path $RootDir 'backend')
node scripts\createTables.js
if (-not $?) { Pop-Location; Die "table creation failed" }
Pop-Location

# ---------- 2. IoT Core ----------
Say "Setting up IoT Core (thing + certs + policy)"
New-Item -ItemType Directory -Force $CertDir | Out-Null
$certPem = Join-Path $CertDir 'backend.pem.crt'
$keyPem  = Join-Path $CertDir 'backend.private.key'
$caPem   = Join-Path $CertDir 'AmazonRootCA1.pem'

aws iot create-thing --thing-name freshshield-backend --region $Region --output text | Out-Null

if (-not (Test-Path $certPem)) {
  $certArn = aws iot create-keys-and-certificate --set-as-active `
    --certificate-pem-outfile $certPem `
    --public-key-outfile  (Join-Path $CertDir 'backend.public.key') `
    --private-key-outfile $keyPem `
    --region $Region --query certificateArn --output text
  if (-not $?) { Die "IoT certificate creation failed" }
  Set-Content (Join-Path $CertDir 'certArn.txt') $certArn

  $policyDoc = (Get-Content (Join-Path $DeployDir 'iot-policy.json') -Raw) -replace 'REGION', $Region -replace 'ACCOUNT', $Account
  $policyFile = Join-Path $env:TEMP 'freshshield-iot-policy.json'
  Set-Content $policyFile $policyDoc -Encoding ascii
  try { aws iot create-policy --policy-name freshshield-backend-policy --policy-document file://$policyFile --region $Region --output text | Out-Null } catch {}
  aws iot attach-policy --policy-name freshshield-backend-policy --target $certArn --region $Region
  aws iot attach-thing-principal --thing-name freshshield-backend --principal $certArn --region $Region
} else { Write-Host "    certs already exist, reusing" }

# Keep the IoT policy in sync with deploy/iot-policy.json (e.g. new topics).
$wantDoc = (Get-Content (Join-Path $DeployDir 'iot-policy.json') -Raw) -replace 'REGION', $Region -replace 'ACCOUNT', $Account
$haveDoc = aws iot get-policy --policy-name freshshield-backend-policy --region $Region --query policyDocument --output text 2>$null
if ($haveDoc -and (($haveDoc -join '') -replace '\s', '') -ne ($wantDoc -replace '\s', '')) {
  Write-Host "    updating IoT policy to match iot-policy.json"
  $old = aws iot list-policy-versions --policy-name freshshield-backend-policy --region $Region --query 'policyVersions[?!isDefaultVersion].versionId' --output text
  $oldIds = @("$old" -split '\s+' | Where-Object { $_ })
  if ($oldIds.Count -ge 4) { aws iot delete-policy-version --policy-name freshshield-backend-policy --policy-version-id ($oldIds | Sort-Object { [int]$_ } | Select-Object -First 1) --region $Region }
  $syncFile = Join-Path $env:TEMP 'freshshield-iot-policy-sync.json'
  Set-Content $syncFile $wantDoc -Encoding ascii
  aws iot create-policy-version --policy-name freshshield-backend-policy --policy-document file://$syncFile --set-as-default --region $Region --output text | Out-Null
}

if (-not (Test-Path $caPem)) {
  Invoke-WebRequest https://www.amazontrust.com/repository/AmazonRootCA1.pem -OutFile $caPem -UseBasicParsing
}
$IotEndpoint = aws iot describe-endpoint --endpoint-type iot:Data-ATS --region $Region --query endpointAddress --output text
Write-Host "    IoT endpoint: $IotEndpoint"

# ---------- 3. EC2: key pair, security group, instance ----------
Say "Preparing EC2 key pair + security group"
if (-not (Test-Path $KeyFile)) {
  aws ec2 create-key-pair --key-name freshshield-key --region $Region --query KeyMaterial --output text | Out-File $KeyFile -Encoding ascii
  if (-not $?) { Die "key pair creation failed (if key exists in AWS but not locally, delete it in the console first)" }
}
$vpc = aws ec2 describe-vpcs --filters Name=isDefault,Values=true --region $Region --query 'Vpcs[0].VpcId' --output text
$sg = aws ec2 describe-security-groups --filters Name=group-name,Values=freshshield-sg "Name=vpc-id,Values=$vpc" --region $Region --query 'SecurityGroups[0].GroupId' --output text 2>$null
if (-not $sg -or $sg -eq 'None') {
  $sg = aws ec2 create-security-group --group-name freshshield-sg --description 'FreshShield web+ssh' --vpc-id $vpc --region $Region --query GroupId --output text
  aws ec2 authorize-security-group-ingress --group-id $sg --protocol tcp --port 22 --cidr 0.0.0.0/0 --region $Region | Out-Null
  aws ec2 authorize-security-group-ingress --group-id $sg --protocol tcp --port 80 --cidr 0.0.0.0/0 --region $Region | Out-Null
}
Write-Host "    security group: $sg"

$existing = aws ec2 describe-instances --filters "Name=tag:Name,Values=freshshield" "Name=instance-state-name,Values=running,pending" --region $Region --query 'Reservations[0].Instances[0].InstanceId' --output text 2>$null
if ($existing -and $existing -ne 'None') {
  $InstanceId = $existing
  Write-Host "    reusing running instance $InstanceId"
} else {
  Say "Launching EC2 instance ($InstanceType, Ubuntu 24.04)"
  $ami = aws ssm get-parameter --name /aws/service/canonical/ubuntu/server/24.04/stable/current/amd64/hvm/ebs-gp3/ami-id --region $Region --query Parameter.Value --output text
  # user-data must have LF endings and no BOM or cloud-init rejects it
  $udFile = Join-Path $env:TEMP 'freshshield-user-data.sh'
  [IO.File]::WriteAllText($udFile, ((Get-Content (Join-Path $DeployDir 'ec2-user-data.sh') -Raw) -replace "`r", ""))
  $InstanceId = aws ec2 run-instances --image-id $ami --instance-type $InstanceType `
    --key-name freshshield-key --security-group-ids $sg `
    --user-data file://$udFile `
    --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=freshshield}]' `
    --region $Region --query 'Instances[0].InstanceId' --output text
  if (-not $?) { Die "instance launch failed" }
  aws ec2 wait instance-running --instance-ids $InstanceId --region $Region
}
$Ip = aws ec2 describe-instances --instance-ids $InstanceId --region $Region --query 'Reservations[0].Instances[0].PublicIpAddress' --output text
Write-Host "    instance $InstanceId at $Ip"

# ---------- 4. wait for SSH + bootstrap ----------
Say "Waiting for SSH + first-boot bootstrap (can take ~3 min)"
$sshArgs = @('-i', $KeyFile, '-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=5', "ubuntu@$Ip")
$deadline = (Get-Date).AddMinutes(8)
do {
  Start-Sleep 10
  $ok = (ssh @sshArgs 'test -f /opt/freshshield/.bootstrapped && echo READY' 2>$null)
} while ($ok -ne 'READY' -and (Get-Date) -lt $deadline)
if ($ok -ne 'READY') { Die "instance did not finish bootstrapping - check EC2 console" }

# ---------- 5. production .env ----------
Say "Generating production backend .env"
$jwt = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
$ingestKey = [guid]::NewGuid().ToString('N')
$ak = aws configure get aws_access_key_id
$sk = aws configure get aws_secret_access_key
@"
PORT=5000
JWT_SECRET=$jwt
INGEST_API_KEY=$ingestKey
USE_LOCAL_DB=0
AWS_REGION=$Region
AWS_ACCESS_KEY_ID=$ak
AWS_SECRET_ACCESS_KEY=$sk
TABLE_PREFIX=$TablePrefix
IOT_ENDPOINT=$IotEndpoint
IOT_TOPIC="freshshield/telemetry/#"
IOT_CLIENT_ID=freshshield-backend
IOT_CERT=./certs/backend.pem.crt
IOT_KEY=./certs/backend.private.key
IOT_CA=./certs/AmazonRootCA1.pem
ML_URL=http://localhost:8000
"@ | Out-File (Join-Path $DeployDir 'env.production') -Encoding ascii

# ---------- 6. build + package + upload ----------
Say "Building frontend"
Push-Location (Join-Path $RootDir 'frontend')
npm run build
if (-not $?) { Pop-Location; Die "frontend build failed" }
Pop-Location

Say "Packaging release"
$stage = Join-Path $DeployDir 'stage'
Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force "$stage\backend\certs", "$stage\ml-service", "$stage\frontend", "$stage\deploy" | Out-Null
Copy-Item "$RootDir\backend\src" "$stage\backend\src" -Recurse
Copy-Item "$RootDir\backend\scripts" "$stage\backend\scripts" -Recurse
Copy-Item "$RootDir\backend\package.json" "$stage\backend\"
Copy-Item (Join-Path $DeployDir 'env.production') "$stage\backend\.env"
Copy-Item "$CertDir\*" "$stage\backend\certs\" -Recurse
Copy-Item "$RootDir\ml-service\app.py", "$RootDir\ml-service\requirements.txt", "$RootDir\ml-service\model.joblib", "$RootDir\ml-service\model_meta.json" "$stage\ml-service\"
Copy-Item "$RootDir\frontend\dist\*" "$stage\frontend\" -Recurse
Copy-Item "$DeployDir\nginx-freshshield.conf", "$DeployDir\freshshield-backend.service", "$DeployDir\freshshield-ml.service", "$DeployDir\remote-setup.sh" "$stage\deploy\"
$tarFile = Join-Path $DeployDir 'freshshield.tar.gz'
Remove-Item $tarFile -Force -ErrorAction SilentlyContinue
tar -czf $tarFile -C $stage backend ml-service frontend deploy
if (-not $?) { Die "packaging failed" }

Say "Uploading to $Ip"
scp -i $KeyFile -o StrictHostKeyChecking=accept-new $tarFile "ubuntu@${Ip}:/tmp/freshshield.tar.gz"
if (-not $?) { Die "upload failed" }

# ---------- 7. remote install ----------
Say "Installing on the server (npm install + python venv + services)"
$setupScript = (Get-Content (Join-Path $DeployDir 'remote-setup.sh') -Raw) -replace "`r", ""
$setupOut = $setupScript | ssh @sshArgs 'bash -s'
$setupOut | ForEach-Object { Write-Host "    $_" }
if ($setupOut -notcontains 'REMOTE SETUP DONE') { Die "remote setup failed - ssh in and check: ssh -i deploy\freshshield-key.pem ubuntu@$Ip" }

# ---------- 8. verify ----------
Say "Verifying"
Start-Sleep 5
try {
  $h = Invoke-RestMethod "http://$Ip/api/health" -TimeoutSec 10
  Write-Host "    health: ok=$($h.ok) iotConfigured=$($h.iotConfigured)" -ForegroundColor Green
} catch { Write-Host "    health check failed - services may still be starting; try http://$Ip in a minute" -ForegroundColor Yellow }

Write-Host ""
Write-Host "============================================================" -ForegroundColor Green
Write-Host " FreshShield is live:  http://$Ip" -ForegroundColor Green
Write-Host " Login: admin@freshshield.com / admin123  (change it!)" -ForegroundColor Green
Write-Host " IoT topic: freshshield/telemetry/<shipmentId>" -ForegroundColor Green
Write-Host " MQTT endpoint: $IotEndpoint" -ForegroundColor Green
Write-Host " SSH: ssh -i deploy\freshshield-key.pem ubuntu@$Ip" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
