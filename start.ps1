$ErrorActionPreference='Stop'
Set-Location $PSScriptRoot
$python=(Resolve-Path .venv/Scripts/python.exe).Path
$ports=@{EASYFIX_WEB_PORT='5273';EASYFIX_API_PORT='8100'}
if(Test-Path .env){Get-Content .env | Where-Object {$_ -match '^(EASYFIX_\w+)=(\d+)'} | ForEach-Object {$ports[$Matches[1]]=$Matches[2]}}
$web=[int]$ports.EASYFIX_WEB_PORT;$api=[int]$ports.EASYFIX_API_PORT
function Test-LocalPort($port) {
 $socket=New-Object Net.Sockets.TcpClient
 try {$socket.Connect('127.0.0.1',$port);return $true} catch {return $false} finally {$socket.Dispose()}
}
function Start-EasyProcess($name,$exe,$arguments,$folder) {
 $file=".local/$name.pid.json"
 if(Test-Path $file){
  $saved=Get-Content $file | ConvertFrom-Json
  $existing=Get-Process -Id $saved.id -ErrorAction SilentlyContinue
  if($existing -and $existing.StartTime.Ticks -eq $saved.ticks){return}
 }
 $proc=Start-Process -WindowStyle Hidden -FilePath $exe -ArgumentList $arguments -WorkingDirectory $folder -RedirectStandardOutput ".local/$name.stdout" -RedirectStandardError ".local/$name.stderr" -PassThru
 @{id=$proc.Id;ticks=$proc.StartTime.Ticks} | ConvertTo-Json | Set-Content $file
}
if(!(Test-LocalPort 27018)){
 if(!(Test-Path .local/mongo/WiredTiger)){throw 'Existing EasyFIX database required'}
 Start-EasyProcess store mongod '--dbpath .local/mongo --replSet easyfix --bind_ip 127.0.0.1 --port 27018 --logpath .local/mongo.log --logappend' .
}
& $python -c "import pymongo;c=pymongo.MongoClient('mongodb://127.0.0.1:27018/?replicaSet=easyfix');assert c.easyfix_dev.system_settings.find_one({'_id':'dispatch'})"
if($LASTEXITCODE){throw 'Database not ready'}
if(!(Test-LocalPort 6379)){
 docker desktop start --timeout 90
 docker compose up -d redis
 if($LASTEXITCODE){throw 'Redis unavailable'}
 Set-Content .local/redis-owned 'easyfix'
}
if(!(Test-LocalPort 5500)){
 docker compose up -d routing
 if($LASTEXITCODE){Write-Warning 'Road routing is not running. Maps still work, but routes are unavailable.'} else {Set-Content .local/routing-owned 'easyfix'}
}
$env:EASYFIX_SCHEMA_READY='1'
$env:PYTHONUTF8='1'
Start-EasyProcess worker $python '-m celery -A app.tasks.jobs:app worker -P solo -n easyfix@%h -l info' server
Start-EasyProcess beat $python '-m celery -A app.tasks.jobs:app beat -s ../.local/easyfix-schedule -l info' server
if(!(Test-LocalPort $api)){Start-EasyProcess api $python "-m uvicorn app.main:app --host 127.0.0.1 --port $api" server}
if(!(Test-LocalPort $web)){Start-EasyProcess web (Get-Command node.exe).Source 'local-server.js' client}
for($i=0;$i -lt 25;$i++){
 try {$ready=Invoke-RestMethod "http://127.0.0.1:$web/api/ready";break} catch {Start-Sleep 1}
}
& ./status.ps1
if(!$ready){throw "Application readiness failed. Check that no other program uses port $web or $api."}
