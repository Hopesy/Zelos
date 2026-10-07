import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const sdk=dirname(fileURLToPath(import.meta.resolve('@earendil-works/pi-coding-agent')));
const {getMcpToolExposure,validateMcpServerConfig}=await import(pathToFileURL(join(sdk,'core/mcp-servers.js')).href);
export {validateMcpServerConfig};
export function orderedMcpExposure(row:any){const rules=row.tool_exposure||{};return Object.fromEntries([...new Set([...(row.tool_exposure_order||[]),...Object.keys(rules)])].filter(key=>Object.hasOwn(rules,key)).map(key=>[key,rules[key]]));}
export function toolExposure(row:any,name:string):string{return getMcpToolExposure({exposure:row.exposure||'deferred',toolExposure:orderedMcpExposure(row)},name);}
export function workspaceMcpSettings(value:any={}){const {toolExposureOrder,...settings}=value;if(settings.toolExposure)settings.toolExposure=orderedMcpExposure({tool_exposure:settings.toolExposure,tool_exposure_order:toolExposureOrder});return settings;}
