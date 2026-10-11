export type ResourceChoice = { kind: 'skill' | 'mcp'; id: string; name: string; description?: string };

export function addResource(current: ResourceChoice[], choice: ResourceChoice) {
  return current.some(item => item.kind === choice.kind && item.id === choice.id) ? current : [...current, { ...choice }];
}

export const resourceKey = (choice: ResourceChoice) => `${choice.kind}:${choice.id}`;
export function sceneResourceChoices(scene: {requiredSkills?:string[];resources?:ResourceChoice[];connectors?:string[]}, skills: string[] = [], connectors: ResourceChoice[] = []) {
  if (scene.resources) return scene.resources.map(item=>({...item}));
  return [...[...new Set([...(scene.requiredSkills || []), ...skills])].map(name=>({kind:'skill' as const,id:name,name})),
    ...connectors.filter(item=>scene.connectors?.includes(item.name))];
}

export function mergeSceneResources(selected: ResourceChoice[], previous: ResourceChoice[], next: ResourceChoice[], removed: Set<string>) {
  const old = new Set(previous.map(resourceKey));
  const manual = selected.filter(item=>!old.has(resourceKey(item)));
  return next.filter(item=>!removed.has(resourceKey(item))).reduce(addResource, manual);
}
