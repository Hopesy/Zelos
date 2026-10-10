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
  guidance: string;
  templates: SceneTemplate[];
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
}
// Previews and committed drafts use precisely the same separator, but never share state.
export function appendTemplate(draft: string, template: string) {
  return draft
    ? draft +
        (draft.endsWith("\n\n") ? "" : draft.endsWith("\n") ? "\n" : "\n\n") +
        template
    : template;
}
