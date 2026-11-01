import { loadPiInternal } from './pi/compatibility.mjs';
// Pi ignores modelsStorePath with modelsPath:null. Supply its store explicitly
// while retaining the ban on ambient models.json/auth.json discovery.
const { FileModelsStore,InMemoryCodingAgentModelsStore } = await loadPiInternal('modelsStore');
export const modelCatalogStore=(path:string)=>new FileModelsStore(path);
export const memoryModelCatalogStore=()=>new InMemoryCodingAgentModelsStore();
