/** Project configuration is editable; task inputs and pinned runtime copies are not. */
export const skillCacheDirectory = '.zelos/runtime/skills';
export const inputDirectory = '.zelos/runtime/inputs';
const normalize = (path: string) => path.replaceAll('\\', '/').replace(/^\.\//, '').toLowerCase();
export const isInternalInput = (path: string) => /^(?:\.zelos\/(?:runtime|inputs|cache)|\.zelos-input)(?:\/|$)/.test(normalize(path));
export const isInputTransferPath = (path: string) => /^(?:\.zelos\/(?:runtime\/)?inputs|\.zelos-input)\//.test(normalize(path)) && !normalize(path).split('/').some(part => part === '..' || part === '.');
export const isReviewArtifact = (path: string) => /(?:^|\/)(?:\.zelos-review|\.zelos-preview)\//.test(normalize(path));
