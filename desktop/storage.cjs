const fs = require('node:fs/promises');
const { join, resolve, relative, sep } = require('node:path');
const { homedir } = require('node:os');

async function directorySize(root) {
  let bytes = 0, entries = 0, partial = false;
  const pending = [root], deadline = Date.now() + 8000;
  while (pending.length) {
    if (Date.now() > deadline || entries > 100000) { partial = true; break; }
    const batch = pending.splice(0, 12);
    await Promise.all(batch.map(async directory => {
      try {
        for (const item of await fs.readdir(directory, { withFileTypes: true })) {
          if (Date.now() > deadline || entries >= 100000) { partial = true; break; }
          entries++;
          if (item.isSymbolicLink()) continue;
          const path = join(directory, item.name);
          if (item.isDirectory()) pending.push(path);
          else if (item.isFile()) { try { bytes += (await fs.lstat(path)).size; } catch { partial = true; } }
        }
      } catch (error) { if (error.code !== 'ENOENT') partial = true; }
    }));
  }
  return { bytes, partial };
}
function workspaceName(value) {
  if (typeof value !== 'string') throw Error('请输入工作空间名称');
  const name = value.trim().normalize('NFC');
  if (!name || name.length > 80 || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) throw Error('名称不能包含路径或系统保留字符');
  return name;
}
function createStorage({ home, read, write, dialog, win, shell, userHome = homedir() }) {
  const defaultDirectory = () => read()?.workspaceDirectory || join(userHome, 'Zelos');
  let choosing = false;
  return {
    defaultDirectory,
    async status() {
      const [size, disk] = await Promise.all([directorySize(home), fs.statfs(home).catch(() => null)]);
      return { appBytes:size.bytes, approximate:size.partial, diskTotal:disk ? disk.blocks * disk.bsize : null, diskAvailable:disk ? disk.bavail * disk.bsize : null, configurationDirectory:home, workspaceDirectory:defaultDirectory() };
    },
    async open() { const error = await shell.openPath(home); if (error) throw Error(error); },
    async chooseDirectory() {
      if (choosing) throw Error('请先完成当前文件夹选择');
      choosing = true;
      try {
        const selected = await dialog.showOpenDialog(win(), { title:'默认工作空间位置', buttonLabel:'使用此文件夹', defaultPath:defaultDirectory(), properties:['openDirectory','createDirectory'] });
        if (selected.canceled || !selected.filePaths[0]) return { cancelled:true };
        const directory = await fs.realpath(selected.filePaths[0]);
        if (!(await fs.stat(directory)).isDirectory()) throw Error('请选择文件夹');
        write({ workspaceDirectory:directory });
        return { cancelled:false, workspaceDirectory:directory };
      } finally { choosing = false; }
    },
    async createWorkspace(name) {
      const clean = workspaceName(name), selected = resolve(defaultDirectory());
      await fs.mkdir(selected, { recursive:true });
      const root = await fs.realpath(selected), target = join(root, clean);
      const rel = relative(root, target);
      if (!rel || rel.startsWith('..' + sep) || rel.includes(sep)) throw Error('无效的工作空间位置');
      try { await fs.mkdir(target); } catch (error) { if (error.code === 'EEXIST') throw Error('已有同名文件夹，请使用其他名称或直接打开它'); throw error; }
      return fs.realpath(target);
    },
  };
}
module.exports = { createStorage, directorySize, workspaceName };
