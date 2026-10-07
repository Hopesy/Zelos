import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
// Pi ignores modelsStorePath with modelsPath:null. Supply its store explicitly
// while retaining the ban on ambient models.json/auth.json discovery.
const sdk=dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const {FileModelsStore,InMemoryCodingAgentModelsStore}=await import(pathToFileURL(join(sdk,'core/models-store.js')).href);
export const modelCatalogStore=(path:string)=>new FileModelsStore(path);
export const memoryModelCatalogStore=()=>new InMemoryCodingAgentModelsStore();
