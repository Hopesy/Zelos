import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import {enterpriseStream} from './model-enterprise.js';
import type {HarnessSettings} from './harness-settings.js';

type Provider = NonNullable<ReturnType<ModelRuntime['getProvider']>>;
/** Endpoint and deployment selection belongs to the account, never to ambient
 * AZURE/AWS variables in the shared application process. */
export function accountProviderBoundary(provider: Provider,harness:HarnessSettings={}) : Provider {
  const options = (model: Parameters<Provider['streamSimple']>[0], value: any) => ({ ...value,
    ...((harness.httpProxy||harness.httpIdleTimeoutMs!==undefined)?{zelosHttpProxy:harness.httpProxy,zelosHttpIdleTimeoutMs:harness.httpIdleTimeoutMs}:{}),
    ...(model.api === 'azure-openai-responses' ? {
      azureBaseUrl: model.baseUrl, azureDeploymentName: model.id, azureApiVersion: 'v1',
      env: { ...value?.env, AZURE_OPENAI_BASE_URL:model.baseUrl, AZURE_OPENAI_DEPLOYMENT_NAME_MAP:`${model.id}=${model.id}`, AZURE_OPENAI_API_VERSION:'v1' },
    } : {}),
    ...(model.api === 'bedrock-converse-stream' ? {
      bearerToken: value?.apiKey,
      region: value?.env?.AWS_REGION || /bedrock-runtime\.([a-z0-9-]+)\./.exec(model.baseUrl)?.[1] || 'us-east-1',
      env: { ...value?.env, AWS_BEDROCK_SKIP_AUTH: '0', AWS_REGION:value?.env?.AWS_REGION || /bedrock-runtime\.([a-z0-9-]+)\./.exec(model.baseUrl)?.[1] || 'us-east-1' },
    } : {}),
  });
  return { ...provider,
    stream: (model, context, value) => (harness.httpProxy||harness.httpIdleTimeoutMs!==undefined||['bedrock-converse-stream','google-vertex'].includes(model.api)?enterpriseStream('stream',model,context,options(model,value)):provider.stream(model, context, options(model, value))) as ReturnType<Provider['stream']>,
    streamSimple: (model, context, value) => (harness.httpProxy||harness.httpIdleTimeoutMs!==undefined||['bedrock-converse-stream','google-vertex'].includes(model.api)?enterpriseStream('streamSimple',model,context,options(model,value)):provider.streamSimple(model, context, options(model, value))) as ReturnType<Provider['streamSimple']>,
  };
}
