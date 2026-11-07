// One distribution contract for the two independently versioned engines.
export const documentServicePackages = Object.freeze({
  cad: { name: 'zelos-recad', version: '0.1.0', capability: 'cad', prefix: 'RECAD' },
  pdf: { name: 'zelos-repdf', version: '0.1.0', capability: 'pdf-connector', prefix: 'REPDF' },
});
