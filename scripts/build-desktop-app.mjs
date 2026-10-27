import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { build, Platform, Arch } = require('electron-builder');
await build({ projectDir: root, targets: Platform.WINDOWS.createTarget(['dir'], Arch.x64),
  config: { extends: root + 'apps/desktop/electron-builder.yml',
    electronVersion: require('electron/package.json').version, electronDist: dirname(require('electron')) } });
