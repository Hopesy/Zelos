import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import {requireBuildSpace} from './build-scratch.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
await requireBuildSpace(root+'release',2*1024**3);
const output=resolve(process.argv[2]||root+'release'),inside=relative(resolve(root,'release'),output);
if(process.argv.length>3||inside==='..'||inside.startsWith('..\\')||inside.startsWith('../')||isAbsolute(inside))throw Error('Desktop output must stay inside release/');
const require = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { build, Platform, Arch } = require('electron-builder');
await build({ projectDir: root, targets: Platform.WINDOWS.createTarget(['dir'], Arch.x64),
  config: { extends: root + 'apps/desktop/electron-builder.yml',
    directories:{output},electronVersion: require('electron/package.json').version, electronDist: dirname(require('electron')) } });
