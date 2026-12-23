[CmdletBinding()]
param(
  [ValidateRange(1024,65533)][int]$Port = 5189,
  [ValidateRange(1024,65533)][int]$HealthPort = 5194,
  [switch]$Prepare,
  [switch]$Build
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$runtime = Join-Path $env:LOCALAPPDATA 'AgroMax\Goruntu-Pilotu'
$venv = Join-Path $runtime 'python'
$python = Join-Path $venv 'Scripts\python.exe'
$weights = Join-Path $runtime 'mobilenetv3-small.safetensors'
$expected = '46D2C063B18125884C48937AFA4C49E18128869E52E8DB96DF48BF0A4D7FF697'
$url = 'https://huggingface.co/timm/mobilenetv3_small_100.lamb_in1k/resolve/76b303ec28c466e9df37f4745dfb7aef20ab87ae/model.safetensors'
$node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
if ($Port -in @($HealthPort, ($HealthPort + 1))) { throw 'HTTP and worker health ports must be distinct.' }
foreach ($portToCheck in @($Port, $HealthPort, ($HealthPort + 1))) {
  if (Get-NetTCPConnection -LocalPort $portToCheck -State Listen -ErrorAction SilentlyContinue) { throw "Port $portToCheck is in use." }
}
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
Push-Location -LiteralPath $repo
try {
  if ($Prepare) {
    if (!(Test-Path -LiteralPath $python)) {
      py -3.12 -m venv $venv
      if ($LASTEXITCODE -ne 0) { throw 'Python 3.12 virtual environment setup failed.' }
    }
    & $python -m pip install --index-url https://download.pytorch.org/whl/cpu torch torchvision
    if ($LASTEXITCODE -ne 0) { throw 'PyTorch CPU setup failed.' }
    & $python -m pip install -r worker/vision/requirements.txt
    if ($LASTEXITCODE -ne 0) { throw 'Vision dependencies setup failed.' }
    if (!(Test-Path -LiteralPath $weights)) {
      $temporary = $weights + '.' + [Guid]::NewGuid().ToString('N') + '.partial'
      try {
        Invoke-WebRequest -Uri $url -OutFile $temporary -TimeoutSec 120
        if ((Get-FileHash -LiteralPath $temporary).Hash -ne $expected) { throw 'The model weight hash did not match.' }
        Move-Item -LiteralPath $temporary -Destination $weights
      } finally { if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary } }
    }
  }
  if (!(Test-Path -LiteralPath $python) -or !(Test-Path -LiteralPath $weights) -or
      (Get-FileHash -LiteralPath $weights).Hash -ne $expected) { throw 'Run this script with -Prepare to set up the vision worker.' }
  if ($Build -or !(Test-Path -LiteralPath '.output/server/index.mjs')) {
    npm run build:commercial
    if ($LASTEXITCODE -ne 0) { throw 'Commercial build failed.' }
  }
  function New-LocalSecret {
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $bytes = New-Object byte[] 32; $random.GetBytes($bytes); [Convert]::ToBase64String($bytes) }
    finally { $random.Dispose() }
  }
  $secretFile = Join-Path $runtime 'session-secret'
  if (!(Test-Path -LiteralPath $secretFile)) { [IO.File]::WriteAllText($secretFile, (New-LocalSecret)) }
  $origin = "http://127.0.0.1:$Port"
  $settings = @{
    HOST = '127.0.0.1'; PORT = [string]$Port; AGROMAX_APP_URL = $origin
    AGROMAX_AUTH_SECRET = [IO.File]::ReadAllText($secretFile)
    AGROMAX_ENFORCE_QUOTAS = 'false'; AGROMAX_VISION_ENABLED = 'true'
    AGROMAX_VISION_FIXTURE = 'false'; AGROMAX_VISION_WORKER_TOKEN = (New-LocalSecret)
    AGROMAX_VISION_API = $origin; AGROMAX_VISION_WEIGHTS = $weights
    AGROMAX_LOCAL_DATA_DIR = (Join-Path $runtime 'postgres'); AGROMAX_LOCAL_OBJECT_DIR = (Join-Path $runtime 'objects')
    WORKFLOW_LOCAL_DATA_DIR = (Join-Path $runtime 'workflow'); WORKFLOW_LOCAL_BASE_URL = $origin
    WORKFLOW_TARGET_WORLD = 'local'; PYTHONIOENCODING = 'utf-8'
  }
  $original = @{}
  $processes = @()
  try {
    foreach ($name in @($settings.Keys) + @('DATABASE_URL','AGROMAX_DATABASE_URL','VERCEL','AGROMAX_VISION_ROLE','AGROMAX_VISION_HEALTH_PORT','AGROMAX_DESKTOP_SAMPLE')) {
      $original[$name] = [Environment]::GetEnvironmentVariable($name)
      [Environment]::SetEnvironmentVariable($name, $settings[$name])
    }
    function Start-LocalProcess($exe, $entry, $log) {
      $processStart = @{
        FilePath = $exe; ArgumentList = $entry; WorkingDirectory = $repo; WindowStyle = 'Hidden'; PassThru = $true
        RedirectStandardOutput = (Join-Path $runtime ($log + '.log'))
        RedirectStandardError = (Join-Path $runtime ($log + '-error.log'))
      }
      Start-Process @processStart
    }
    $processes += Start-LocalProcess $node '.output/server/index.mjs' 'web'
    foreach ($worker in @(@{Role='infer';Port=$HealthPort}, @{Role='train';Port=$HealthPort+1})) {
      [Environment]::SetEnvironmentVariable('AGROMAX_VISION_ROLE', $worker.Role)
      [Environment]::SetEnvironmentVariable('AGROMAX_VISION_HEALTH_PORT', [string]$worker.Port)
      $processes += Start-LocalProcess $python 'worker/vision/serve.py' $worker.Role
    }
    $deadline = (Get-Date).AddSeconds(35)
    $ready = $false
    do {
      try {
        $web = Invoke-RestMethod "$origin/api/runtime" -TimeoutSec 2
        $infer = Invoke-RestMethod "http://127.0.0.1:$HealthPort/health" -TimeoutSec 2
        $train = Invoke-RestMethod ("http://127.0.0.1:" + ($HealthPort + 1) + '/health') -TimeoutSec 2
        $ready = $web.runtime -eq 'commercial' -and $infer.role -eq 'infer' -and $train.role -eq 'train'
      } catch { Start-Sleep -Milliseconds 300 }
    } until ($ready -or (Get-Date) -ge $deadline)
    if (!$ready) { throw "Local vision services did not start. Check logs under $runtime." }
    [pscustomobject]@{ Workspace = "$origin/#field-studio"; ProcessIds = ($processes.Id -join ', '); DataDirectory = $runtime }
  } catch {
    foreach ($server in $processes) {
      if (!$server.HasExited) { & taskkill.exe /PID $server.Id /T /F | Out-Null }
    }
    throw
  } finally {
    foreach ($name in $original.Keys) { [Environment]::SetEnvironmentVariable($name, $original[$name]) }
  }
} finally { Pop-Location }
