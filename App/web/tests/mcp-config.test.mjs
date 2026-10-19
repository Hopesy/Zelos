import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMcpConfig } from '../src/lib/mcp-config.ts';
import { mcpInput } from '../../server/dist/mcp-schema.js';
const read = value => parseMcpConfig(JSON.stringify(value));
test('standard npx/uvx configurations retain executable, exact arguments and environment', () => {
  const configs = read({mcpServers:{playwright:{args:['@playwright/mcp@latest'],command:'npx',type:'stdio'},python:{command:'uvx',args:['--from','my package','server',''],env:{TOKEN:'literal value'}}}});
  assert.deepEqual(configs[0],{name:'playwright',enabled:true,connection:{transport:'stdio',command:'npx',args:['@playwright/mcp@latest'],env:{}}});
  assert.equal(configs[1].connection.command,'uvx');
  assert.deepEqual(configs[1].connection.args,['--from','my package','server','']);
  assert.deepEqual(configs[1].connection.env,{TOKEN:'literal value'});
  for(const {enabled,...value} of configs)mcpInput.parse(value);
});
test('BOM files, HTTP aliases, disabled connections and supported authentication retain their meaning', () => {
  const source={servers:{remote:{type:'streamable-http',url:'https://example.com/mcp',headers:{Authorization:'Bearer test'},oauth:{clientId:'id',clientSecret:'secret',scope:'read'},disabled:true,timeoutMs:90000}}};
  const [config]=parseMcpConfig('\uFEFF'+JSON.stringify(source));
  assert.equal(config.enabled,false);assert.equal(config.connection.transport,'http');assert.equal(config.connection.oauth.clientSecret,'secret');assert.equal(config.timeoutMs,90000);
  const {enabled,...value}=config;mcpInput.parse(value);
  assert.equal(parseMcpConfig('{"command":"node","args":[]}', 'single')[0].name,'single');
});
test('invalid or lossy imports fail before any request and errors do not echo secret values', () => {
  assert.throws(()=>parseMcpConfig('{"token":"SUPERSECRET" broken'), error=>!error.message.includes('SUPERSECRET')&&error.message.includes('JSON'));
  for(const value of [null,[],{mcpServers:[]},{mcpServers:{}},{mcpServers:{a:{command:'npx',args:'package'}}},{mcpServers:{a:{type:'stdio'}}},{mcpServers:{a:{command:'npx',env:{TOKEN:123}}}},{mcpServers:{a:{type:'sse',url:'https://example.com'}}},{mcpServers:{a:{command:'npx',url:'https://example.com'}}},{mcpServers:{a:{command:'npx',envFile:'.env'}}},{mcpServers:{a:{command:'npx',enabled:true,disabled:true}}},{mcpServers:{a:{command:'npx',type:'stdio',transport:'http'}}},{mcpServers:{a:{command:'npx'},' a ':{command:'uvx'}}}]) assert.throws(()=>read(value));
  assert.throws(()=>parseMcpConfig(' '.repeat(1024*1024+1)),/1 MB/);
});
