param(
  [Parameter(Mandatory)][string]$NativeInstall,
  [Parameter(Mandatory)][string]$OutputDirectory,
  [string]$RehearsalRuntime,
  [string]$VisionRuntime,
  [string]$VisionBaseAssets,
  [string]$VisionManifestUrl,
  [string]$VisionManifestPublicKey
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$native = (Resolve-Path -LiteralPath $NativeInstall).Path
$output = [IO.Path]::GetFullPath($OutputDirectory)
if (Test-Path -LiteralPath $output) { throw 'Choose a new package directory.' }
if (!(Test-Path -LiteralPath "$native/bin/AgroMax-QGroundControl.exe") -or !(Test-Path -LiteralPath "$native/bin/Qt6WebEngineCore.dll")) {
  throw 'A native Qt WebEngine install is required.'
}
$node = (Get-Command node -CommandType Application).Source
$csc = Join-Path $env:windir 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if (!(Test-Path -LiteralPath $csc)) { throw '.NET Framework C# compiler not found.' }
if ($VisionRuntime) {
  $VisionRuntime = (Resolve-Path -LiteralPath $VisionRuntime).Path
  if (!(Test-Path -LiteralPath "$VisionRuntime/python.exe") -or (Test-Path -LiteralPath "$VisionRuntime/pyvenv.cfg")) {
    throw 'VisionRuntime must be a self-contained Python 3.12 runtime.'
  }
  $previousPythonPath = $env:PYTHONPATH
  try {
    $env:PYTHONPATH = $null
    & "$VisionRuntime/python.exe" -I -c "import sys, importlib.metadata as m, onnxruntime, rasterio, torch, cryptography; assert sys.version_info[:2] == (3,12); assert not any('AGPL' in ((d.metadata.get('License') or '') + (d.metadata.get('License-Expression') or '') + ' '.join(d.metadata.get_all('Classifier') or [])).upper() or (d.metadata.get('Name') or '').lower().replace('_','-') in {'ultra'+'lytics','rfdetr-plus','rf-detr-plus'} for d in m.distributions())"
    if ($LASTEXITCODE) { throw 'The supplied vision runtime failed dependency or license validation.' }
  } finally {
    $env:PYTHONPATH = $previousPythonPath
  }
}
if ($VisionManifestUrl -or $VisionManifestPublicKey) {
  $uri = $null
  if (![Uri]::TryCreate($VisionManifestUrl, [UriKind]::Absolute, [ref]$uri) -or
      $uri.Scheme -ne 'https' -or $uri.UserInfo -or $uri.Fragment -or
      $VisionManifestPublicKey -notmatch '^[A-Za-z0-9+/]{43}=$') {
    throw 'A HTTPS model manifest address and an Ed25519 public key are required.'
  }
}
function Copy-Tree($Source, $Destination) {
  & robocopy $Source $Destination /E /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "Package copy failed for $Source" }
}
Push-Location -LiteralPath $repo
try {
  npm run build:commercial
  if ($LASTEXITCODE) { throw 'Commercial bundle build failed.' }
  New-Item -ItemType Directory -Path $output | Out-Null
  Copy-Tree $native "$output/desktop"
  Copy-Tree "$repo/.output" "$output/workspace/.output"
  Copy-Tree "$repo/commercial/db/migrations" "$output/workspace/commercial/db/migrations"
  New-Item -ItemType Directory -Path "$output/workspace/demo" | Out-Null
  Copy-Item -LiteralPath "$repo/demo/agromax-demo-v1.json" -Destination "$output/workspace/demo"
  Copy-Item -LiteralPath $node -Destination "$output/workspace/node.exe"
  if ($RehearsalRuntime) {
    Copy-Tree ((Resolve-Path -LiteralPath $RehearsalRuntime).Path) "$output/workspace/rehearsal-runtime"
    Copy-Item -LiteralPath "$repo/scripts/rehearsal-sitl.py" -Destination "$output/workspace/rehearsal-runtime/driver.py" -Force
  }
  & robocopy "$repo/worker/vision" "$output/workspace/worker/vision" /E /XD __pycache__ /R:2 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw 'Vision worker copy failed.' }
  if ($VisionRuntime) { Copy-Tree $VisionRuntime "$output/workspace/vision-runtime" }
  if ($VisionBaseAssets) {
    $assetRoot = (Resolve-Path -LiteralPath $VisionBaseAssets).Path
    $assetOutput = New-Item -ItemType Directory -Path "$output/workspace/vision-assets"
    $assets = [ordered]@{
      'rf-detr-small.pth' = 'd81979a9213a2109345158ce9232668df4c1ae52e9b8db3f2ec0a8cbad959b33'
      'dinov2-base.safetensors' = '55cbb5d887b336d430e649c277b85a1429e724871f9d02ac16203235886d8c7b'
      'dinov2-base-fp16.onnx' = '817da6e8f3d712f51fea237d991d2cddb426a6a2ef8a965f31262e56c52d5605'
    }
    foreach ($asset in $assets.Keys) {
      $path = Join-Path $assetRoot $asset
      if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $assets[$asset]) {
        throw "Vision base asset digest mismatch: $asset"
      }
      Copy-Item -LiteralPath $path -Destination $assetOutput
    }
    Copy-Item -LiteralPath "$repo/worker/vision/MODEL-NOTICES.md" -Destination $assetOutput
    Copy-Item -LiteralPath "$repo/worker/vision/MODEL-LICENSE-Apache-2.0.txt" -Destination $assetOutput
  }
  if ($VisionManifestUrl) {
    $VisionManifestUrl, $VisionManifestPublicKey | Set-Content -LiteralPath "$output/workspace/vision-release.txt" -Encoding utf8
  }
  $launcher = Join-Path $output 'AgroMax OS.exe'
  $source = Join-Path $repo 'tools/qgroundcontrol/AgroMaxLauncher.cs'
  & $csc /nologo /target:winexe /platform:x64 /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "/out:$launcher" $source
  if ($LASTEXITCODE) { throw 'Windows launcher compilation failed.' }
  Write-Output $launcher
} finally {
  Pop-Location
}
