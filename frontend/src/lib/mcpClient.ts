export interface McpAuthConfig {
  type: 'none' | 'bearer' | 'apikey' | 'basic' | 'oauth';
  token?: string;
  headerName?: string;
  apiKey?: string;
  username?: string;
  password?: string;
  oauthUrl?: string;
}

export interface McpServerLike {
  id: string;
  name: string;
  type: 'stdio' | 'http' | 'sse';
  url?: string;
  headers?: Record<string, string>;
  auth?: McpAuthConfig;
}

export interface McpTestResult {
  ok: boolean;
  status?: number;
  sessionId?: string;
  error?: string;
  serverInfo?: { name?: string; version?: string };
}

const SESSION_STORAGE_KEY = 'openultron-mcp-sessions';

type SessionMap = Record<string, string>;

function readSessions(): SessionMap {
  try {
    return JSON.parse(localStorage.getItem(SESSION_STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function writeSessions(map: SessionMap) {
  localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(map));
}

export function getStoredSessionId(serverId: string): string | undefined {
  return readSessions()[serverId];
}

export function setStoredSessionId(serverId: string, sessionId: string) {
  const map = readSessions();
  map[serverId] = sessionId;
  writeSessions(map);
}

export function clearStoredSessionId(serverId: string) {
  const map = readSessions();
  delete map[serverId];
  writeSessions(map);
}

function buildAuthHeaders(auth?: McpAuthConfig): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!auth || auth.type === 'none') return headers;
  if (auth.type === 'bearer' && auth.token) {
    headers['Authorization'] = `Bearer ${auth.token}`;
  } else if (auth.type === 'apikey' && auth.apiKey) {
    headers[auth.headerName || 'X-API-Key'] = auth.apiKey;
  } else if (auth.type === 'basic' && auth.username && auth.password) {
    const encoded = btoa(`${auth.username}:${auth.password}`);
    headers['Authorization'] = `Basic ${encoded}`;
  } else if (auth.type === 'oauth' && auth.token) {
    headers['Authorization'] = `Bearer ${auth.token}`;
  }
  return headers;
}

function mergeHeaders(server: McpServerLike): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'Accept': 'application/json, text/event-stream',
    ...(server.headers || {}),
    ...buildAuthHeaders(server.auth),
  };
}

function parseSseChunk(text: string): any | null {
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith('data:')) {
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        return JSON.parse(payload);
      } catch {
        // continue
      }
    }
  }
  return null;
}

async function readBody(res: Response): Promise<any | null> {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/event-stream')) {
    const text = await res.text();
    return parseSseChunk(text);
  }
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export async function testMcpConnection(server: McpServerLike): Promise<McpTestResult> {
  if (server.type === 'stdio') {
    return { ok: false, error: 'Connection test is only available for HTTP/SSE servers.' };
  }
  if (!server.url) {
    return { ok: false, error: 'Server URL is missing.' };
  }

  const payload = {
    jsonrpc: '2.0',
    id: 'init-' + Date.now(),
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'OpenUltron', version: '1.0.0' },
    },
  };

  try {
    const res = await withTimeout((signal) =>
      fetch(server.url!, {
        method: 'POST',
        headers: mergeHeaders(server),
        body: JSON.stringify(payload),
        signal,
      })
    );

    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch {}
      return {
        ok: false,
        status: res.status,
        error: `HTTP ${res.status} ${res.statusText}${detail ? ' — ' + detail : ''}`,
      };
    }

    const sessionId =
      res.headers.get('Mcp-Session-Id') ||
      res.headers.get('mcp-session-id') ||
      undefined;

    if (sessionId) setStoredSessionId(server.id, sessionId);

    const body = await readBody(res);
    const serverInfo = body?.result?.serverInfo || undefined;

    return { ok: true, status: res.status, sessionId, serverInfo };
  } catch (err: any) {
    const msg = err?.name === 'AbortError' ? 'Request timed out' : (err?.message || 'Network error');
    if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('CORS')) {
      return { 
        ok: false, 
        error: 'Network/CORS error — the MCP server does not allow browser requests, or the URL is unreachable. Check the URL, use an API Key/Bearer token, and verify the server allows CORS.' 
      };
    }
    return { ok: false, error: msg };
  }
}

export async function sendMcpRequest(
  server: McpServerLike,
  method: string,
  params: Record<string, any> = {}
): Promise<any> {
  if (!server.url) throw new Error('Server URL is missing.');
  const sessionId = getStoredSessionId(server.id);
  const headers: Record<string, string> = mergeHeaders(server);
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;

  const body = {
    jsonrpc: '2.0',
    id: 'req-' + Date.now(),
    method,
    params,
  };

  const res = await fetch(server.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status} ${res.statusText}${text ? ' — ' + text.slice(0, 200) : ''}`);
  }

  return readBody(res);
}

// OAuth client storage keys
const OAUTH_STORAGE_PREFIX = 'openultron-mcp-oauth-';

export interface McpOAuthToken {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
}

export function getStoredOAuth(serverId: string): McpOAuthToken | null {
  try {
    const raw = localStorage.getItem(`${OAUTH_STORAGE_PREFIX}${serverId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed.expiresAt && Date.now() >= parsed.expiresAt * 1000 - 60000) {
      clearStoredOAuth(serverId);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearStoredOAuth(serverId: string) {
  try {
    localStorage.removeItem(`${OAUTH_STORAGE_PREFIX}${serverId}`);
  } catch {
    // localStorage might not be available
  }
}

function base64urlEncode(data: ArrayBuffer | Uint8Array): string {
  const bytes = new Uint8Array(data);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

async function sha256(message: string): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  return crypto.subtle.digest('SHA-256', encoder.encode(message));
}

async function generatePKCE(): Promise<{ verifier: string; challenge: string }> {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  
  // Create a random base for the verifier
  let verifier = '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  for (let i = 0; i < 32; i++) {
    verifier += alphabet[bytes[i] % alphabet.length];
  }
  
  try {
    const hashBuffer = await sha256(verifier);
    const challenge = base64urlEncode(hashBuffer);
    return { verifier, challenge };
  } catch (e) {
    // Fallback to simple hash for older browsers
    const fallbackChallenge = btoa(verifier).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
    return { verifier, challenge: fallbackChallenge };
  }
}

export async function startOAuthFlow(server: McpServerLike): Promise<McpOAuthToken> {
  if (server.type === 'stdio') {
    throw new Error('OAuth flow is only available for HTTP/SSE servers.');
  }

  const stored = getStoredOAuth(server.id);
  if (stored) return stored;

  let authorizationEndpoint = 'https://panel.mcaffen.de/oauth/authorize';
  
  try {
    const res = await fetch(`${server.url}/.well-known/openid-configuration`, {
      method: 'GET',
      headers: {'Accept': 'application/json'},
    });
    
    if (res.ok) {
      const config = await res.json();
      authorizationEndpoint = config.authorization_endpoint || authorizationEndpoint;
    }
  } catch (err) {
    // Discovery failed, use hardcoded endpoints
  }

  const pkce = await generatePKCE();
  const redirectUriStr = `${window.location.origin}/oauth/callback`;
  const state = crypto.randomUUID();
  
  const popupUrl = `${authorizationEndpoint}?` + new URLSearchParams({
    client_id: 'app-web-openultron',
    redirect_uri: redirectUriStr,
    response_type: 'code',
    code_challenge: pkce.challenge,
    code_challenge_method: 'S256',
    state: state,
    scope: 'mcp',
  }).toString();

  const popup = window.open(popupUrl, 'OAuthLoginPopup', `width=500,height=700`);
  
  if (!popup) {
    throw new Error('Popup blocked by browser');
  }

  return await handleOAuthFlow(server.id, state, pkce, redirectUriStr, popup);
}

async function handleOAuthFlow(
  serverId: string,
  expectedState: string,
  pkce: { verifier: string; challenge: string },
  redirectUriStr: string,
  popup: any
): Promise<McpOAuthToken> {
  const timeout = setTimeout(() => {
    throw new Error('OAuth flow timed out');
  }, 90000);

  return new Promise((resolve, reject) => {
    window.addEventListener('message', (event) => {
      if (event.data?.type === 'oauth-callback' && event.origin === window.location.origin) {
        const { code, state: savedState } = event.data;
        
        if (savedState !== expectedState) {
          reject(new Error('State mismatch'));
          return;
        }
        
        sessionStorage.removeItem(`openultron-mcp-oauth-callback-${serverId}`);
        exchangeTokenAndStore(serverId, 'app-web-openultron', pkce.verifier, redirectUriStr, code!)
          .then(token => {
            clearTimeout(timeout);
            window.removeEventListener('message', messageHandler);
            resolve(token);
          })
          .catch(err => {
            clearTimeout(timeout);
            window.removeEventListener('message', messageHandler);
            reject(err);
          });
      }
    }, false);

    const pollInterval = setInterval(() => {
      if (popup?.closed) {
        clearInterval(pollInterval);
        
        const callbackData = sessionStorage.getItem(`openultron-mcp-oauth-callback-${serverId}`);
        if (callbackData) {
          try {
            const { code } = JSON.parse(callbackData);
            sessionStorage.removeItem(`openultron-mcp-oauth-callback-${serverId}`);
            
            exchangeTokenAndStore(serverId, 'app-web-openultron', pkce.verifier, redirectUriStr, code)
              .then(token => {
                clearTimeout(timeout);
                clearInterval(pollInterval);
                window.removeEventListener('message', messageHandler);
                resolve(token);
              })
              .catch(err => {
                clearTimeout(timeout);
                clearInterval(pollInterval);
                window.removeEventListener('message', messageHandler);
                reject(err);
              });
          } catch (e) {}
        } else if (!popup?.url?.includes('/oauth/callback')) {
          const token = getStoredOAuth(serverId);
          if (token) {
            clearTimeout(timeout);
            clearInterval(pollInterval);
            window.removeEventListener('message', messageHandler);
            resolve(token);
          } else {
            reject(new Error('Popup closed without receiving authorization code'));
          }
        }
      }
    }, 1000);

    function messageHandler() {}
  });
}

async function exchangeTokenAndStore(
  serverId: string,
  clientId: string,
  codeVerifier: string,
  redirectUriStr: string,
  code?: string
): Promise<McpOAuthToken> {
  if (!code) {
    const token = getStoredOAuth(serverId);
    if (token) return token;
    throw new Error('No authorization code received from OAuth provider');
  }

  const params = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: 'app-web-openultron',
    redirect_uri: redirectUriStr,
    code_verifier: codeVerifier,
    client_secret: '',
  });

  try {
    const res = await fetch(`https://panel.mcaffen.de/oauth/token?${params}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Token exchange failed: ${res.status} ${text}`);
    }

    const token = await res.json();
    token.expiresAt = Math.floor((Date.now() + (token.expires_in || 3600) * 1000) / 1000);
    
    localStorage.setItem(`${OAUTH_STORAGE_PREFIX}${serverId}`, JSON.stringify(token));
    
    return token;
  } catch (err: any) {
    if (err.message?.includes('Failed to fetch') || err.message?.includes('CORS')) {
      throw new Error('Direct fetch failed - OAuth callback page should handle token exchange');
    }
    throw err;
  }
}

export function refreshOAuthToken(serverId: string): Promise<string | null> {
  const stored = getStoredOAuth(serverId);
  if (!stored || Date.now() < (stored.expiresAt || 0) * 1000 - 60000) {
    return Promise.resolve(stored?.accessToken || null);
  }

  // Token expired, need to re-authenticate
  clearStoredOAuth(serverId);
  throw new Error('Token has expired and needs re-authentication');
}
