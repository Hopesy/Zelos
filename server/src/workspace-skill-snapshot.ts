import { z } from 'zod';
import { validateSkillFiles } from './skill-bundle.js';
export const discoveredSkillSchema = z.object({
  path: z.string().max(240), entryPath: z.string().min(1).max(180),
  files: z.array(z.object({ path: z.string().min(1).max(180), data: z.string().max(5_600_000) })).min(1).max(512),
});
export type DiscoveredSkill = z.infer<typeof discoveredSkillSchema>;
export function validateDiscoveredSkill(skill: DiscoveredSkill) { return validateSkillFiles(skill.files, skill.entryPath); }
