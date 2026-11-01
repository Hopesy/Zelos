declare const __ZELOS_BUILD__: { version: string; buildId: string; builtAt: string; channel: string };
export const frontendBuild = typeof __ZELOS_BUILD__ === 'undefined' ? { version: '0.1.0', buildId: 'development', builtAt: '', channel: 'development' } : __ZELOS_BUILD__;
