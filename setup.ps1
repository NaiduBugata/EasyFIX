$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
foreach($tool in 'node','npm.cmd','mongod','docker','python'){Get-Command $tool | Out-Null}
if(!(Test-Path .venv/Scripts/python.exe)){python -m venv .venv}
.venv\Scripts\python.exe -m pip install -r server/requirements-dev.txt
if($LASTEXITCODE){throw 'Python installation failed'}
.venv\Scripts\python.exe -m playwright install chromium
if($LASTEXITCODE){throw 'Chromium installation failed'}
if(!(Test-Path client/node_modules)){npm.cmd --prefix client ci}
if(!(Test-Path server/.env)){throw 'Configure server/.env from .env.example with the existing database and unique local credentials'}
if(!(Test-Path .local/mongo/WiredTiger)){throw 'Expected original data directory. No replacement created.'}
& ./start.ps1
