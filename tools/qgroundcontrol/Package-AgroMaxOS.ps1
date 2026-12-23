param(
  [Parameter(Mandatory)][string]$NativeInstall,
  [Parameter(Mandatory)][string]$OutputDirectory,
  [string]$RehearsalRuntime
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
  Copy-Tree "$repo/worker/vision" "$output/workspace/worker/vision"
  $launcher = Join-Path $output 'AgroMax OS.exe'
  $source = Join-Path $repo 'tools/qgroundcontrol/AgroMaxLauncher.cs'
  & $csc /nologo /target:winexe /platform:x64 /optimize+ /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "/out:$launcher" $source
  if ($LASTEXITCODE) { throw 'Windows launcher compilation failed.' }
  Write-Output $launcher
} finally {
  Pop-Location
}
