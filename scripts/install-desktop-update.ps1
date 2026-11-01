param([Parameter(Mandatory=$true)][string]$Installer,[Parameter(Mandatory=$true)][string]$Destination,[int]$WaitForPid=0,[switch]$AllowUnsigned)
$ErrorActionPreference='Stop'
$installerPath=(Resolve-Path -LiteralPath $Installer).Path
$installRoot=(Resolve-Path -LiteralPath $Destination).Path.TrimEnd('\')
if (-not (Test-Path -LiteralPath (Join-Path $installRoot 'Zelos.exe'))) { throw 'Zelos installation directory is required' }
$updateRoot=Split-Path -LiteralPath $installerPath
$manifest=Get-Content -LiteralPath (Join-Path $updateRoot 'desktop-package.json') -Raw | ConvertFrom-Json
if ($manifest.schema -ne 1 -or $manifest.installer.file -ne [IO.Path]::GetFileName($installerPath)) { throw 'Installer manifest mismatch' }
if (-not $manifest.payload -or $manifest.payload.Count -lt 1) { throw 'Installer payload manifest is required' }
foreach ($item in $manifest.payload) {
  if ($item.path -match '[\\:]' -or ($item.path -split '/' | Where-Object { $_ -eq '' -or $_ -eq '.' -or $_ -eq '..' }) -or $item.sha256 -notmatch '^[a-f0-9]{64}$' -or $item.bytes -lt 0) { throw 'Invalid installer payload entry' }
}
if ((Get-Item -LiteralPath $installerPath).Length -ne $manifest.installer.bytes -or (Get-FileHash -LiteralPath $installerPath -Algorithm SHA256).Hash.ToLowerInvariant() -ne $manifest.installer.sha256) { throw 'Installer checksum mismatch' }
$signature=(Get-AuthenticodeSignature -LiteralPath $installerPath).Status.ToString()
if ($signature -ne 'Valid' -and -not ($AllowUnsigned -and $signature -eq 'NotSigned')) { throw 'A valid installer signature is required' }
Set-Content -LiteralPath (Join-Path $updateRoot 'ready') -Value $PID -Encoding ASCII
if ($WaitForPid -gt 0) { Wait-Process -Id $WaitForPid -Timeout 120 -ErrorAction SilentlyContinue; if (Get-Process -Id $WaitForPid -ErrorAction SilentlyContinue) { throw 'Zelos is still running' } }
if (Test-Path -LiteralPath (Join-Path $updateRoot 'cancel')) { throw 'Update preparation was cancelled' }
$parent=Split-Path -LiteralPath $installRoot
$backupRoot=Join-Path $parent ((Split-Path -Leaf $installRoot)+'-backup-'+(Get-Date -Format 'yyyyMMdd-HHmmss'))
if ([IO.Path]::GetFullPath($backupRoot) -eq $installRoot -or (Test-Path -LiteralPath $backupRoot)) { throw 'Backup destination is occupied' }
$record=[ordered]@{status='backing-up';destination=$installRoot;backup=$backupRoot;version=$manifest.version;installerSha256=$manifest.installer.sha256}
$record | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $updateRoot 'result.json') -Encoding UTF8
$backupReady=$false
try {
  # A same-volume directory rename retains deep paths and avoids old uninstallers'
  # per-file moves. The new installer recreates its registration and shortcuts.
  if ((Split-Path -LiteralPath $backupRoot) -ne $parent -or (Split-Path -LiteralPath $installRoot) -ne $parent) { throw 'Backup path validation failed' }
  Move-Item -LiteralPath $installRoot -Destination $backupRoot
  $backupReady=$true
  New-Item -ItemType Directory -Path $installRoot | Out-Null
  $record.status='installing'
  $record | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $updateRoot 'result.json') -Encoding UTF8
  $process=Start-Process -FilePath $installerPath -ArgumentList "/S /D=$installRoot" -WindowStyle Hidden -PassThru
  if (-not $process.WaitForExit(600000)) { throw 'Installer timed out; backup retained' }
  $process.Refresh()
  if ($process.ExitCode -ne 0) { throw "Installer exited $($process.ExitCode); backup retained" }
  # Verify Node before using its long-path-aware filesystem for the full payload.
  $nodeEntry=@($manifest.payload | Where-Object { $_.path -eq 'resources/runtime/node.exe' })
  $nodeExecutable=Join-Path $installRoot 'resources/runtime/node.exe'
  if ($nodeEntry.Count -ne 1 -or (Get-FileHash -LiteralPath $nodeExecutable -Algorithm SHA256).Hash.ToLowerInvariant() -ne $nodeEntry[0].sha256) { throw 'Installed Node checksum mismatch' }
  $verifier=Join-Path $updateRoot 'verify-install.mjs'
  @'
import {readFile,stat} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
const [root,index]=process.argv.slice(2),manifest=JSON.parse((await readFile(index,'utf8')).replace(/^\uFEFF/,''));
async function verify(item){
  if(typeof item.path!=='string'||item.path.split('/').some(part=>!part||part==='.'||part==='..'||/[\\:]/.test(part)))throw Error('Invalid payload path');
  const file=join(root,item.path);if((await stat(file)).size!==item.bytes)throw Error('Installed size mismatch: '+item.path);
  const hash=createHash('sha256');for await(const bytes of createReadStream(file))hash.update(bytes);
  if(hash.digest('hex')!==item.sha256)throw Error('Installed checksum mismatch: '+item.path);
}
for(let i=0;i<manifest.payload.length;i+=8)await Promise.all(manifest.payload.slice(i,i+8).map(verify));
console.log('Installed payload verified: '+manifest.payload.length+' files');
'@ | Set-Content -LiteralPath $verifier -Encoding UTF8
  $env:NODE_OPTIONS='';$env:NODE_PATH=''
  & $nodeExecutable $verifier $installRoot (Join-Path $updateRoot 'desktop-package.json')
  if ($LASTEXITCODE -ne 0) { throw 'Installed payload verification failed' }
  $record.status='installed'
} catch {
  $record.status='failed';$record.error=$_.Exception.Message
  if ($backupReady -and (-not $process -or $process.HasExited)) {
    $failedRoot=$installRoot+'-failed-'+(Get-Date -Format 'yyyyMMdd-HHmmss')
    if ((Split-Path -LiteralPath $failedRoot) -ne $parent -or (Split-Path -LiteralPath $backupRoot) -ne $parent -or (Test-Path -LiteralPath $failedRoot)) { throw 'Rollback path validation failed; backup retained' }
    if (Test-Path -LiteralPath $installRoot) { Move-Item -LiteralPath $installRoot -Destination $failedRoot }
    Move-Item -LiteralPath $backupRoot -Destination $installRoot
    $record.status='rolled-back';$record.failedInstallation=$failedRoot
  }
  throw
}
finally { $record | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $updateRoot 'result.json') -Encoding UTF8 }
Start-Process -FilePath (Join-Path $installRoot 'Zelos.exe') -WindowStyle Hidden
