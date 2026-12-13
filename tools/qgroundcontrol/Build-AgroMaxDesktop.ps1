[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Source,
    [Parameter(Mandatory)][string]$Qt,
    [Parameter(Mandatory)][string]$BuildDirectory,
    [Parameter(Mandatory)][string]$Python,
    [ValidateRange(1, 16)][int]$Jobs = 4
)

$ErrorActionPreference = 'Stop'
$Source = (Resolve-Path -LiteralPath $Source).Path
$Qt = (Resolve-Path -LiteralPath $Qt).Path
$Python = (Resolve-Path -LiteralPath $Python).Path
$BuildDirectory = [IO.Path]::GetFullPath($BuildDirectory)
New-Item -ItemType Directory -Force -Path $BuildDirectory | Out-Null

if (!(Test-Path -LiteralPath "$Source/src/MainWindow/AgroMaxDesktop.qml")) {
    throw 'Apply brand.mjs and desktop.mjs to the pinned source checkout first.'
}
if (!(Test-Path -LiteralPath "$Qt/lib/cmake/Qt6WebEngineQuick/Qt6WebEngineQuickConfig.cmake")) {
    throw 'The selected Qt SDK lacks Qt WebEngine Quick.'
}
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio/Installer/vswhere.exe'
$vs = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (!$vs) { throw 'Install Visual Studio C++ x64 build tools.' }
$vsDev = Join-Path $vs 'Common7/Tools/VsDevCmd.bat'
$visualCMake = Join-Path $vs 'Common7/IDE/CommonExtensions/Microsoft/CMake'
$cmake = (Get-Command cmake -ErrorAction SilentlyContinue).Source
if (!$cmake) { $cmake = Join-Path $visualCMake 'CMake/bin/cmake.exe' }
$ninja = (Get-Command ninja -ErrorAction SilentlyContinue).Source
if (!$ninja) { $ninja = Join-Path $visualCMake 'Ninja/ninja.exe' }
if (!(Test-Path -LiteralPath $cmake) -or !(Test-Path -LiteralPath $ninja)) {
    throw 'CMake and Ninja are required.'
}
$commandFile = Join-Path $BuildDirectory 'build-agromax.cmd'
$buildEnvironment = @{
    AGROMAX_QGC_VSDEV = $vsDev
    AGROMAX_QGC_CMAKE = $cmake
    AGROMAX_QGC_NINJA = $ninja
    AGROMAX_QGC_SOURCE = $Source
    AGROMAX_QGC_OUTPUT = $BuildDirectory
    AGROMAX_QGC_QT = $Qt
    AGROMAX_QGC_PYTHON = $Python
    AGROMAX_QGC_JOBS = [string]$Jobs
}
@'
@echo off
call "%AGROMAX_QGC_VSDEV%" -arch=x64 -host_arch=x64
if errorlevel 1 exit /b %errorlevel%
"%AGROMAX_QGC_CMAKE%" -S "%AGROMAX_QGC_SOURCE%" -B "%AGROMAX_QGC_OUTPUT%" -G Ninja "-DCMAKE_MAKE_PROGRAM=%AGROMAX_QGC_NINJA%" "-DCMAKE_PREFIX_PATH=%AGROMAX_QGC_QT%" "-DPython3_EXECUTABLE=%AGROMAX_QGC_PYTHON%" -DCMAKE_BUILD_TYPE=Release -DQGC_APP_NAME=AgroMax-QGroundControl -DQGC_ORG_NAME=AgroMax -DQGC_ENABLE_GST_VIDEOSTREAMING=ON
if errorlevel 1 exit /b %errorlevel%
"%AGROMAX_QGC_CMAKE%" --build "%AGROMAX_QGC_OUTPUT%" --parallel %AGROMAX_QGC_JOBS%
if errorlevel 1 exit /b %errorlevel%
"%AGROMAX_QGC_CMAKE%" --install "%AGROMAX_QGC_OUTPUT%" --prefix "%AGROMAX_QGC_OUTPUT%/install"
exit /b %errorlevel%
'@ | Set-Content -LiteralPath $commandFile -Encoding ascii
$previousEnvironment = @{}
try {
    foreach ($key in $buildEnvironment.Keys) {
        $previousEnvironment[$key] = [Environment]::GetEnvironmentVariable($key)
        [Environment]::SetEnvironmentVariable($key, $buildEnvironment[$key])
    }
    & $commandFile
    $result = $LASTEXITCODE
} finally {
    foreach ($key in $previousEnvironment.Keys) {
        [Environment]::SetEnvironmentVariable($key, $previousEnvironment[$key])
    }
}
exit $result
