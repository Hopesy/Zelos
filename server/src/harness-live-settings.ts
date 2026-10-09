import {SettingsManager} from '@earendil-works/pi-coding-agent';
type Settings=ReturnType<SettingsManager['getSettings']>;
/** Reload reads the newly staged effective configuration, including removals. */
export function liveHarnessSettings(initial:Settings){
 let global=JSON.stringify(initial),project='{}';
 const manager=SettingsManager.fromStorage({withLock(scope,update){const next=update(scope==='global'?global:project);if(next!==undefined){if(scope==='global')global=next;else project=next;}}});
 return {manager,async replace(settings:Settings){await manager.flush();global=JSON.stringify(settings);project='{}';}};
}
