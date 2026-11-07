import assert from 'node:assert/strict';
import {mkdir,readdir,copyFile,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';

export async function prepareInstallerIncludes({includes,templates,root}) {
  await mkdir(includes);
  // Preserve cwd precedence for the builder's multiUser.nsh over NSIS's own
  // differently cased MultiUser.nsh. All copies exist only in build scratch.
  for(const entry of await readdir(templates))if(entry.endsWith('.nsh'))
    await copyFile(join(templates,entry),join(includes,entry));
  const template=await readFile(join(templates,'include/extractAppPackage.nsh'),'utf8');
  const macro=/^!macro decompress\r?\n[\s\S]*?^!macroend/gm;
  assert.equal([...template.matchAll(macro)].length,1,'NSIS extraction template changed');
  const replacement=await readFile(join(root,'apps/desktop/installer-extract.nsh'),'utf8');
  await writeFile(join(includes,'extractAppPackage.nsh'),template.replace(macro,()=>replacement));
  await writeFile(join(includes,'uninstaller.nsh'),longPathUninstaller(
    await readFile(join(templates,'uninstaller.nsh'),'utf8'),
    await readFile(join(root,'apps/desktop/installer-long-paths.nsh'),'utf8')));
  await writeFile(join(includes,'installUtil.nsh'),currentUpgradeUninstaller(
    await readFile(join(templates,'include/installUtil.nsh'),'utf8')));
}

function replaceOnce(source, before, after) {
  assert.equal(source.split(before).length, 2, 'Pinned NSIS template changed: ' + before);
  return source.replace(before, () => after);
}

/** Thin overrides for electron-builder 26.17.0; never edit node_modules. */
export function longPathUninstaller(source, header) {
  source = replaceOnce(source, '  # delete the installed files', '  Call un.zelosPreparePaths\n\n  # delete the installed files');
  assert.equal(source.split('$INSTDIR$R0').length - 1, 7, 'Review NSIS atomic move/restore paths');
  assert.equal(source.split('$PLUGINSDIR\\old-install').length - 1, 6, 'Review NSIS backup paths');
  source = source.replaceAll('$INSTDIR$R0', '$zelosLongInstallPath$R0')
    .replaceAll('$PLUGINSDIR\\old-install', '$zelosLongBackupPath');
  source = replaceOnce(source, '    RMDir /r $INSTDIR', '    RMDir /r "$zelosLongInstallPath"');
  return header + '\n' + source;
}

export function currentUpgradeUninstaller(source) {
  // Old installed uninstallers still have MAX_PATH bugs. Use the newly built,
  // signed uninstaller, retaining upstream registry lookup, flags and failures.
  source = replaceOnce(source, '  !insertmacro copyFile "$uninstallerFileName" "$uninstallerFileNameTemp"',
    '  File /oname=$PLUGINSDIR\\old-uninstaller.exe "${UNINSTALLER_OUT_FILE}"');
  // A launch policy failure must remain visible; retry the same current helper.
  source = replaceOnce(source, 'ExecWait \'"$uninstallerFileName" /S /KEEP_APP_DATA $0 _?=$installationDir\' $R0',
    'ExecWait \'"$uninstallerFileNameTemp" /S /KEEP_APP_DATA $0 _?=$installationDir\' $R0');
  return '!define ZELOS_CURRENT_UPGRADE_UNINSTALLER 1\n' + source;
}
