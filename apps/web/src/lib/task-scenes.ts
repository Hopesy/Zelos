export type SceneMode = "office" | "code" | "design";
export interface SceneTemplate {
  id: string;
  title: string;
  prompt: string;
}
export interface TaskScene {
  id: string;
  mode: SceneMode;
  name: string;
  icon: string;
  skills: string[];
  requiredSkills?: string[];
  connectors?: string[];
  guidance: string;
  templates: SceneTemplate[];
  provider?: {packageId:string;revision:string;sceneId:string;name:string;version?:string;checksum:string};
}
export interface SceneSelection {
  id: string;
  templateId?: string;
}
export interface SceneContext {
  id: string;
  name: string;
  icon: string;
  templateId?: string;
  templateTitle?: string;
  skills?: string[];
  requiredSkills?: string[];
  connectors?: string[];
  resources?: import('./composer-resources').ResourceChoice[];
}

// Both entry points browse the same selection. Other scenes remain searchable
// and join the browse list when the user favorites them.
const featuredSceneIds = new Set([
  'drawings', 'digitize-drawings', 'documents', 'finance', 'data', 'slides', 'research',
  'development', 'web-development', 'web-design', 'branding',
]);
export function browseTaskScenes(
  catalog: readonly TaskScene[],
  favorites: readonly string[],
  options: { query?: string; onlyFavorites?: boolean } = {},
): TaskScene[] {
  const query = options.query?.trim().toLowerCase() || '';
  const favoriteIds = new Set(favorites);
  return catalog.filter(scene => {
    if (options.onlyFavorites && !favoriteIds.has(scene.id)) return false;
    if (!query) return !!scene.provider || featuredSceneIds.has(scene.id) || favoriteIds.has(scene.id);
    return [scene.name, scene.guidance, ...scene.templates.map(template => template.title)]
      .join(' ').toLowerCase().includes(query);
  }).sort((a, b) => Number(favoriteIds.has(b.id)) - Number(favoriteIds.has(a.id)));
}
// Previews and committed drafts use precisely the same separator, but never share state.
export function appendTemplate(draft: string, template: string) {
  return draft
    ? draft +
        (draft.endsWith("\n\n") ? "" : draft.endsWith("\n") ? "\n" : "\n\n") +
        template
    : template;
}
