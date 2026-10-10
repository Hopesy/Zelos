import { mkdir, writeFile } from 'node:fs/promises';
import { builtinSkill, builtinSkillNames } from '../src/builtin-skills.ts';
const output = new URL('../dist/builtin-skills/', import.meta.url);
await mkdir(output, { recursive: true });
for (const name of builtinSkillNames) {
  await writeFile(new URL(`${name}.json`, output), JSON.stringify(await builtinSkill(name)));
}
