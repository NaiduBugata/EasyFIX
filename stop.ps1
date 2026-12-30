param([switch]$AppOnly)
Set-Location $PSScriptRoot
foreach($name in 'web','beat','worker','api'){
 $file=".local/$name.pid.json"
 if(Test-Path $file){
  $saved=Get-Content $file | ConvertFrom-Json
  $proc=Get-Process -Id $saved.id -ErrorAction SilentlyContinue
  if($proc -and $proc.StartTime.Ticks -eq $saved.ticks){
   Get-CimInstance Win32_Process -Filter "ParentProcessId=$($proc.Id)" | Where-Object {$_.Name -eq "python.exe" -and $_.CommandLine -match "app.tasks.jobs|app.main:app"} | ForEach-Object {Stop-Process -Id $_.ProcessId -ErrorAction Stop}
   if(!$proc.HasExited){Stop-Process -InputObject $proc -ErrorAction Stop}
   $proc.WaitForExit()
  }
 }
}
if(!$AppOnly){
 if(Test-Path .local/redis-owned){ docker compose stop redis }
 if(Test-Path .local/routing-owned){ docker compose stop routing }
 if(Test-Path .local/store.pid.json){
  $saved=Get-Content .local/store.pid.json | ConvertFrom-Json
  $proc=Get-Process -Id $saved.id -ErrorAction SilentlyContinue
  if($proc -and $proc.StartTime.Ticks -eq $saved.ticks){
   .venv\Scripts\python.exe -c "import pymongo;c=pymongo.MongoClient('mongodb://127.0.0.1:27018/?directConnection=true');assert c.admin.command('serverStatus')['pid']==$($saved.id) and c.admin.command('hello')['setName']=='easyfix';exec('try: c.admin.command(\x27shutdown\x27)\nexcept pymongo.errors.AutoReconnect: pass')"
  }
 }
}
