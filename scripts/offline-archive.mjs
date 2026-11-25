import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, rename, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { create as createTar, extract as extractTar } from 'tar';

const exec = promisify(execFile);
async function windowsZip(operation,archive,directory){
  const command="$ErrorActionPreference='Stop'; $env:PSModulePath=$PSHOME+'\\Modules'; Add-Type -AssemblyName System.IO.Compression.FileSystem; "+
    (operation==='pack'?"[IO.Compression.ZipFile]::CreateFromDirectory($env:ZELOS_ARCHIVE_DIRECTORY,$env:ZELOS_ARCHIVE_FILE,[IO.Compression.CompressionLevel]::Optimal,$false,[Text.Encoding]::UTF8)":"[IO.Compression.ZipFile]::ExtractToDirectory($env:ZELOS_ARCHIVE_FILE,$env:ZELOS_ARCHIVE_DIRECTORY,[Text.Encoding]::UTF8)");
  await exec('powershell.exe',['-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(command,'utf16le').toString('base64')],{windowsHide:true,env:{...process.env,ZELOS_ARCHIVE_FILE:archive,ZELOS_ARCHIVE_DIRECTORY:resolve(directory)}});
}
export function offlineArchiveFormat(path) {
  if (path.endsWith('.zip')) return 'zip';
  if (path.endsWith('.tar.gz')) return 'tar.gz';
  throw Error('Offline package output must end in .zip or .tar.gz');
}

export function offlineBundleName(app, stamp = new Date().toISOString().replaceAll(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')) {
  return `zelos-app-offline-${app.version}-${app.platform.replace('/', '-')}-${stamp}.zip`;
}

// Archive the directory's contents so install.cmd is at the extraction root.
// .NET preserves Unicode paths and dotfiles in Windows ZIPs; Linux uses zip.
export async function packOfflineDirectory(directory, output) {
  const archive = resolve(output), format = offlineArchiveFormat(archive);
  if(process.platform==='win32'){
    const temporary=archive+'.'+randomUUID()+'.tmp';
    try{if(format==='zip')await windowsZip('pack',temporary,directory);else await createTar({gzip:true,cwd:resolve(directory),file:temporary},['.']);await rename(temporary,archive);}
    finally{await unlink(temporary).catch(error=>{if(error.code!=='ENOENT')throw error;});}
    return;
  }
  const command = format === 'zip' ? 'zip' : 'tar';
  const args = format === 'tar.gz' ? ['-czf', archive, '.'] : ['-q', '-r', archive, '.'];
  await exec(command, args, { cwd: directory, windowsHide: true });
}

export async function extractOfflineArchive(archive, directory) {
  const format = offlineArchiveFormat(archive);
  await mkdir(directory, { recursive: true });
  if(process.platform==='win32'){if(format==='zip')await windowsZip('extract',resolve(archive),directory);else await extractTar({cwd:resolve(directory),file:resolve(archive)});return;}
  if (format === 'zip')
    await exec('unzip', ['-q', resolve(archive), '-d', resolve(directory)], { windowsHide: true });
  else await exec('tar', ['-xf', resolve(archive), '-C', resolve(directory)], { windowsHide: true });
}
