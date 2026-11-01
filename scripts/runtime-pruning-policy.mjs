// These paths are verified against the pinned packages' Node entry points.
// Preserve licenses, runtime TypeScript and PDF.js public entry points.
export function runtimePruningReason(pkg,path){
  path=path.replaceAll('\\','/');
  if(/\.d\.(ts|mts|cts)$|\.map$|\.tsbuildinfo$/.test(path))return 'development-metadata';
  if(pkg?.name==='pi-web-access'&&/^pi-web-fetch-demo\.mp4$/.test(path))return 'demo';
  if(pkg?.name==='pi-web-access'&&pkg.version==='0.36.0'&&path==='banner.png')return 'marketing-image';
  if(pkg?.name==='pdfkit'&&pkg.version==='0.20.2'&&path.startsWith('.yarn/'))return 'development-tool';
  if(pkg?.name==='exceljs'&&pkg.version==='4.4.0'&&path.startsWith('dist/'))return 'browser-build';
  return null;
}
