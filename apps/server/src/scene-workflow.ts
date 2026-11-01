export type SceneWorkflow='terminal-recognition'|'drawing-digitization';
type Context={id?:string;provider?:unknown;workflow?:SceneWorkflow};
/** Declarative host contracts survive package namespacing. Legacy task IDs keep
 * their original behavior while new plugins opt in through static metadata. */
export function sceneWorkflow(scene?:Context|null):SceneWorkflow|undefined{
  return scene?.workflow || (!scene?.provider ? scene?.id==='drawings'?'terminal-recognition':scene?.id==='digitize-drawings'?'drawing-digitization':undefined : undefined);
}
export const isDrawingScene=(scene?:Context|null)=>!!sceneWorkflow(scene);
export const isDigitizationScene=(scene?:Context|null)=>sceneWorkflow(scene)==='drawing-digitization';
export const isTerminalScene=(scene?:Context|null)=>sceneWorkflow(scene)==='terminal-recognition';
