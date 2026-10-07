import {createHash} from 'node:crypto';
import {mcpConnection,mcpToolExposure} from './mcp-schema.js';
import {validateMcpServerConfig} from './mcp-exposure.js';

/** Registrations are runtime resources, scoped to one authenticated conversation.
 * Their encrypted rows also give OAuth a durable identity across reconnects. */
export function mcpRegistration(task:any,entry:any,target:'desktop'|'cloud'){
 if(typeof entry?.extensionPath!=='string'||!entry.extensionPath)throw Error('MCP 注册缺少插件归属');
 const config=validateMcpServerConfig(entry.name,entry.config);
 if(typeof config==='string')throw Error(config);
 if(config.auth)throw Error('插件 MCP 的模型账号凭据不能直接转发，请使用此 MCP 自身的 OAuth 或请求头凭据');
 if(config.oauth&&(config.oauth.callbackPort||config.oauth.callbackUrl))throw Error('MCP 登录使用 Zelos 的账号回调地址；请在连接配置中注册该地址');
 const metadata={description:config.description,exposure:config.exposure||'codemode'};
 const connection=mcpConnection.parse('command' in config?{...metadata,transport:'stdio',command:config.command,args:config.args,env:config.env,cwd:config.cwd}:
  {...metadata,transport:'http',url:config.url,headers:config.headers,oauth:config.oauth?{clientId:config.oauth.clientId,clientSecret:config.oauth.clientSecret,scope:config.oauth.scope,clientRegistration:config.oauth.clientRegistration,clientName:config.oauth.clientName,authServerMetadataUrl:config.oauth.authServerMetadataUrl,clientMetadataUrl:entry.config.oauth?.clientMetadataUrl}:undefined});
 const id=createHash('sha256').update(JSON.stringify([task.owner_id,task.id,entry.extensionPath,entry.name])).digest('hex');
 return {id,name:entry.name,extensionPath:entry.extensionPath,connection,target,enabled:config.enabled!==false,timeoutMs:Math.max(1000,Math.min(2147468647,Math.ceil((config.timeout||60)*1000))),toolExposure:mcpToolExposure.parse(config.toolExposure||{})};
}
