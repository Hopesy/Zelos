/** Shared by HTTP imports, native executors and the desktop directory picker. */
export const skillPackageLimits = Object.freeze({
  version: 2, maxFiles: 512, maxBytes: 4 * 1024 * 1024, maxFileBytes: 4 * 1024 * 1024,
});
export const skillEncodedFileLimit = Math.ceil(skillPackageLimits.maxFileBytes / 3) * 4;
export const skillPackageBodyLimit = 8 * 1024 * 1024;
