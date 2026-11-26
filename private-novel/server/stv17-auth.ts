import {handleAuth, safeEqual, sameOrigin, secure, type Env} from './auth';
import {isAndroidAppRequest, type AndroidAppApiEnv} from './android-app-api';

export interface Stv17AuthEnv extends Partial<Env>, AndroidAppApiEnv {
  CLOUD_ACCESS_TOKEN_HASH?: string;
  PUBLIC_LIBRARY?: string;
}

const EXTENSION_ORIGIN_RE = /^(?:chrome-extension:\/\/[a-p]{32}|moz-extension:\/\/[0-9a-f-]{36})$/i;
const HEX_256_RE = /^[a-f0-9]{64}$/;
const ALLOWED_HEADERS = new Set(['accept', 'authorization', 'content-type']);
const EXPOSED_HEADERS = 'X-Content-SHA256, Content-Length, X-Library-Access';

export function isExtensionOrigin(origin: string | null): boolean {
  return !!origin && EXTENSION_ORIGIN_RE.test(origin);
}

export function isAllowedStv17Origin(request: Request, env: Stv17AuthEnv): boolean {
  return (
    sameOrigin(request) ||
    isAndroidAppRequest(request, env) ||
    isExtensionOrigin(request.headers.get('Origin'))
  );
}

export function withStv17Cors(request: Request, env: Stv17AuthEnv, response: Response): Response {
  const origin = request.headers.get('Origin');
  if (!origin || (!isExtensionOrigin(origin) && !isAndroidAppRequest(request, env))) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Expose-Headers', EXPOSED_HEADERS);
  headers.append('Vary', 'Origin');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function handleStv17Preflight(
  request: Request,
  env: Stv17AuthEnv,
  allowedMethods: readonly string[],
): Response | null {
  const preflightMethod = request.headers.get('Access-Control-Request-Method');
  if (request.method !== 'OPTIONS' || !preflightMethod) return null;
  const origin = request.headers.get('Origin');
  const headers = new Headers({
    Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
  });
  const reqHeaders = (request.headers.get('Access-Control-Request-Headers') ?? '')
    .split(',')
    .map(name => name.trim().toLowerCase())
    .filter(Boolean);
  if (
    !origin ||
    !isAllowedStv17Origin(request, env) ||
    !allowedMethods.includes(preflightMethod) ||
    reqHeaders.some(name => !ALLOWED_HEADERS.has(name))
  ) {
    return new Response(null, {status: 403, headers});
  }
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', allowedMethods.join(', '));
  if (reqHeaders.length) headers.set('Access-Control-Allow-Headers', reqHeaders.join(', '));
  headers.set('Access-Control-Max-Age', '600');
  return new Response(null, {status: 204, headers});
}

function failure(status: number, error: string): Response {
  return secure(Response.json({error}, {status}));
}

export async function authorizeStv17Request(
  request: Request,
  env: Stv17AuthEnv,
  next: () => Promise<Response>,
  options: {requireDb?: boolean} = {},
): Promise<Response> {
  if (env.PUBLIC_LIBRARY !== undefined && env.PUBLIC_LIBRARY !== '0' && env.PUBLIC_LIBRARY !== '1') {
    return withStv17Cors(request, env, failure(503, 'cloud_auth_unavailable'));
  }

  if (env.PUBLIC_LIBRARY === '1') {
    if (options.requireDb !== false && !env.DB) {
      return withStv17Cors(request, env, failure(503, 'cloud_auth_unavailable'));
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !isAllowedStv17Origin(request, env)) {
      return withStv17Cors(request, env, failure(403, 'invalid_origin'));
    }
    const response = secure(await next());
    response.headers.set('X-Library-Access', 'public');
    return withStv17Cors(request, env, response);
  }

  if (env.CLOUD_ACCESS_TOKEN_HASH !== undefined) {
    try {
      const configured = env.CLOUD_ACCESS_TOKEN_HASH;
      if ((options.requireDb !== false && !env.DB) || typeof configured !== 'string' || !HEX_256_RE.test(configured)) {
        return withStv17Cors(request, env, failure(503, 'cloud_auth_unavailable'));
      }
      const auth = /^([a-zA-Z]{6}) ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') ?? '');
      if (!auth || auth[1].toLowerCase() !== 'bearer') {
        return withStv17Cors(request, env, failure(401, 'unauthorized'));
      }
      const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(auth[2])));
      const expected = new Uint8Array(32);
      for (let i = 0; i < expected.length; i++) expected[i] = parseInt(configured.slice(i * 2, i * 2 + 2), 16);
      if (!safeEqual(actual, expected)) {
        return withStv17Cors(request, env, failure(401, 'unauthorized'));
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !isAllowedStv17Origin(request, env)) {
        return withStv17Cors(request, env, failure(403, 'invalid_origin'));
      }
      return withStv17Cors(request, env, secure(await next()));
    } catch {
      return withStv17Cors(request, env, failure(503, 'cloud_auth_unavailable'));
    }
  }

  if (!env.DB || !env.AUTH_PASSWORD_HASH) {
    return withStv17Cors(request, env, failure(503, 'cloud_auth_unavailable'));
  }
  const response = await handleAuth(request, env as Env, next);
  return withStv17Cors(request, env, response);
}
