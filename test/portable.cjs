const {spawnSync}=require('node:child_process');
const path=require('node:path');
const fs=require('node:fs');
const {version}=require('../package.json');
const exe=path.resolve('dist','Tailtalk-'+version+'-win-x64.exe');
if(process.platform!=='win32'||!fs.existsSync(exe))throw Error('Windows portable build required');
const profile=fs.mkdtempSync(path.resolve('dist','test-profile-'));
const script=String.raw`
$ErrorActionPreference='Stop'
$launch=Start-Process -FilePath $env:TT_EXE -ArgumentList ('--user-data-dir="'+$env:TT_PROFILE+'"') -PassThru -WindowStyle Hidden
try {
  for($tick=0; $tick -lt 80; $tick++){
    Start-Sleep -Milliseconds 500
    if($launch.HasExited){throw "Portable launcher exited early $($launch.ExitCode)"}
    $child=Get-CimInstance Win32_Process -Filter "Name='Tailtalk.exe'" | Where-Object { $_.ParentProcessId -eq $launch.Id -and $_.CommandLine.Contains($env:TT_PROFILE) } | Select-Object -First 1
    if($child){
      $window=Get-Process -Id $child.ProcessId
      if($window.MainWindowTitle -eq 'Tailtalk' -and $window.Responding){
        Start-Sleep -Seconds 2
        $window.Refresh()
        if($window.HasExited -or !$window.Responding){throw 'Window failed'}
        Write-Output 'Portable Tailtalk window opened and responded'
        [void]$window.CloseMainWindow()
        if(!$launch.WaitForExit(15000)){throw 'Launcher failed to close'}
        exit 0
      }
    }
  }
  throw 'No responsive Tailtalk window'
} finally {
  if(!$launch.HasExited){taskkill.exe /PID $launch.Id /T /F}
}
`;
const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
  env:{...process.env,TT_EXE:exe,TT_PROFILE:profile},stdio:'inherit',windowsHide:true,timeout:85000
});
if(result.status!==0)throw result.error||Error('Portable smoke check failed');
