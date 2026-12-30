Set-Location $PSScriptRoot
$env:PYTEST_DISABLE_PLUGIN_AUTOLOAD='1'
$env:PYTHONUTF8='1'
Push-Location server
try {
 ..\.venv\Scripts\python.exe scripts/test_runner.py
 if($LASTEXITCODE){throw "Regression failed"}
} finally {Pop-Location}
npm.cmd --prefix client run build
if($LASTEXITCODE){throw "Build failed"}

Write-Host "EasyFIX regression and client build passed"
exit 0
