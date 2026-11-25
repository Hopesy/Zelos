import { z } from 'zod';
import { validateSkillFiles } from './skill-bundle.js';
import { skillPackageLimits, skillEncodedFileLimit } from './skill-package-limits.mjs';
export const discoveredSkillSchema = z.object({
  path: z.string().max(240), entryPath: z.string().min(1).max(180),
  files: z.array(z.object({ path: z.string().min(1).max(180), data: z.string().max(skillEncodedFileLimit) })).min(1).max(skillPackageLimits.maxFiles),
});
export type DiscoveredSkill = z.infer<typeof discoveredSkillSchema>;
export function validateDiscoveredSkill(skill: DiscoveredSkill) { return validateSkillFiles(skill.files, skill.entryPath); }
