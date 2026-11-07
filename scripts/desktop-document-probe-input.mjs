import {readFile} from 'node:fs/promises';
import {join} from 'node:path';

/** The installed and local package checks execute identical code and fixtures. */
export async function desktopDocumentProbeInput(root){
  const valid=await readFile(join(root,'tests/tooling/fixtures/recad-release-probe.dwg'));
  const rejected=await readFile(join(root,'tests/tooling/fixtures/release-probe.dwg'));
  return `const cadFixture=Buffer.from('${valid.toString('base64')}','base64');\nconst cadRejectedFixture=Buffer.from('${rejected.toString('base64')}','base64');\n`
    + await readFile(join(root,'scripts/desktop-document-probe.mjs'),'utf8');
}
