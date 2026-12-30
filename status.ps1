Set-Location $PSScriptRoot
foreach($name in 'api','worker','beat'){
 $file=".local/$name.pid.json"
 if(Test-Path $file){
  $saved=Get-Content $file | ConvertFrom-Json
  $proc=Get-Process -Id $saved.id -ErrorAction SilentlyContinue
  if($proc -and $proc.StartTime.Ticks -eq $saved.ticks){"$name Running"}else{"$name Offline"}
 }else{"$name Unverified"}
}
.venv\Scripts\python.exe server/scripts/status.py
