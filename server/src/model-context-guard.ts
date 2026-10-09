import {findPackageJSON} from 'node:module';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=dirname(findPackageJSON('@earendil-works/pi-ai',import.meta.resolve('@earendil-works/pi-coding-agent'))!);
export const {estimateContextTokens,estimateTextTokens}=await import(pathToFileURL(join(root,'dist/utils/estimate.js')).href);
export const {getCurrentTools}=await import(pathToFileURL(join(root,'dist/utils/transcript.js')).href);
