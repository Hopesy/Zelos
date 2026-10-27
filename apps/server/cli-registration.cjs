const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');

function registration(root) {
  const directory = path.resolve(root), service = path.join(directory, 'resources', 'service');
  const entry = path.join(service, 'cli-entry.mjs'), node = path.join(directory, 'resources', 'runtime', 'node.exe');
  for (const file of [entry, node, path.join(directory, 'bin', 'zelos.cmd')]) if (!fs.statSync(file).isFile()) throw Error('CLI installation is incomplete');
  return { schema: 1, version: JSON.parse(fs.readFileSync(path.join(service, 'package.json'), 'utf8')).version,
    root: directory, entry, node, bin: path.join(directory, 'bin') };
}
function manage(action, root) {
  if (!['install', 'uninstall'].includes(action) || !root || process.platform !== 'win32') throw Error('Usage: cli-registration.cjs install|uninstall <installation>');
  const descriptor = registration(root);
  const file = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Zelos', 'cli-installation.json');
  // Read/write the unexpanded user Path through one registry handle. Machine
  // entries and other applications' entries are preserved, including %variables%.
  const script = `$ErrorActionPreference='Stop'; $key=[Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment'); try { $old=[string]$key.GetValue('Path','',[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames); $parts=@($old.Split(';') | Where-Object { $_ -and $_.Trim('"').TrimEnd('\\') -ine $env:ZELOS_REG_BIN.TrimEnd('\\') }); if ($env:ZELOS_REG_ACTION -eq 'install') { $parts=@($env:ZELOS_REG_BIN)+$parts }; $next=$parts -join ';'; $key.SetValue('Path',$next,[Microsoft.Win32.RegistryValueKind]::ExpandString) } finally { $key.Close() }; Add-Type -Namespace Zelos -Name EnvironmentBroadcast -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr SendMessageTimeout(System.IntPtr h, uint m, System.UIntPtr w, string l, uint f, uint t, out System.UIntPtr r);'; $result=[UIntPtr]::Zero; [void][Zelos.EnvironmentBroadcast]::SendMessageTimeout([IntPtr]0xffff,0x1a,[UIntPtr]::Zero,'Environment',2,2000,[ref]$result)`;
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PSMODULEPATH'));
  const child = spawnSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, encoding: 'utf8', env: { ...env, ZELOS_REG_BIN: descriptor.bin, ZELOS_REG_ACTION: action } });
  if (child.status !== 0) throw Error('CLI PATH registration failed: ' + (child.stderr || child.error?.message || child.status));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (action === 'install') {
    const temporary = file + '.' + randomUUID() + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(descriptor, null, 2) + '\n', { mode: 0o600 }); fs.renameSync(temporary, file);
  } else {
    let saved; try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (saved?.root?.toLowerCase() === descriptor.root.toLowerCase()) fs.unlinkSync(file);
  }
  console.log(`Zelos CLI ${action}: ${descriptor.bin}`);
}
module.exports = { registration, manage };
if (require.main === module) {
  try { manage(process.argv[2], process.argv[3]); } catch (error) { console.error(error.message); process.exitCode = 2; }
}
