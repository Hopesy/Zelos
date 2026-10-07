import { McpOAuthProvider, authorizeMcp, parseWwwAuthenticate, stepUpScope } from '@earendil-works/pi-mcp/oauth';
import { LATEST_PROTOCOL_VERSION } from '@earendil-works/pi-mcp';

/** Runs in the isolated MCP client. Only the authenticated host receives state;
 * callers must never put this result in tool events or execution receipts. */
export async function oauthFlow(connection, operation, fetch, signal) {
  if (connection.transport !== 'http' || Object.keys(connection.headers).some(key => key.toLowerCase() === 'authorization'))
    throw Error('OAuth 登录需要不含 Authorization 请求头的 HTTP 连接');
  let state = structuredClone(operation.state), authorizationUrl;
  const provider = new McpOAuthProvider({ serverUrl: connection.url, redirectUrl: operation.redirectUrl,
    clientMetadata: { client_name: connection.oauth?.clientName||'Zelos', ...(connection.oauth?.scope ? { scope: connection.oauth.scope } : {}) },
    clientId: connection.oauth?.clientId, clientSecret: connection.oauth?.clientSecret,
    ...(connection.oauth?.clientRegistration === 'cimd' ? { clientMetadataDocument: metadata => {
      if (!metadata?.client_id_metadata_document_supported || !metadata.token_endpoint_auth_methods_supported?.includes('none'))
        throw Error('此授权服务不支持公开客户端 CIMD，请选择动态注册或预注册客户端');
      return { url: connection.oauth.clientMetadataUrl, redirectUrl: operation.redirectUrl };
    } } : {}),
    store: { load: () => state, save: value => { state = value; } },
    onRedirect: url => { authorizationUrl = url.href; },
  });
  if (operation.phase === 'start') {
    await provider.invalidateCredentials('verifier');
    if (state) delete state.oauthState;
  }
  if (operation.phase === 'finish' && !operation.code) throw Error('缺少授权码');
  const guarded = (url, init = {}) => (fetch || globalThis.fetch)(url, { ...init, signal: AbortSignal.any([signal, ...(init.signal ? [init.signal] : [])]) });
  let challenge = operation.challenge;
  if (operation.phase === 'start' && !challenge?.resourceMetadataUrl) {
    const response = await guarded(connection.url, { method: 'POST', headers: { ...connection.headers, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 'oauth-discovery', method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'zelos', version: '0.1.0' } } }) });
    const advertised = parseWwwAuthenticate(response.headers.get('www-authenticate'));
    challenge = { ...challenge, resourceMetadataUrl: advertised.resourceMetadataUrl?.href, scope: stepUpScope(challenge?.scope, advertised.scope) };
    await response.body?.cancel();
  }
  const result = await authorizeMcp(provider, { serverUrl: connection.url, fetch: guarded,
    authorizationServerMetadataUrl:connection.oauth?.authServerMetadataUrl?new URL(connection.oauth.authServerMetadataUrl):undefined,
    skipRefresh: operation.phase === 'start', authorizationCode: operation.code, iss: operation.iss,
    scope: stepUpScope(connection.oauth?.scope, challenge?.scope), resourceMetadataUrl: challenge?.resourceMetadataUrl ? new URL(challenge.resourceMetadataUrl) : undefined,
  });
  signal.throwIfAborted();
  if (operation.phase === 'refresh' && result !== 'AUTHORIZED') {
    delete state.tokens; delete state.tokensExpireAt; delete state.codeVerifier; delete state.oauthState;
    return { state, required: true };
  }
  if (result === 'AUTHORIZED') { delete state.codeVerifier; delete state.oauthState; }
  return { state, authorizationUrl, authorized: result === 'AUTHORIZED', challenge };
}
