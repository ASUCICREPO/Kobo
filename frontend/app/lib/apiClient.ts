'use client';

import { getIdToken, signOut } from './auth';
import { COGNITO_CLIENT_ID, assertConfig, getRegion } from '../config/api';

interface RequestOptions {
  method?: string;
  body?: unknown;
  skipAuth?: boolean;
}

/** Error thrown for non-2xx responses and network/timeout failures. */
export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_ATTEMPTS = 3;
const RETRY_BASE_DELAY_MS = 1_000;
// POST is excluded: retrying a non-idempotent call could repeat its side effects.
const RETRYABLE_METHODS = new Set(['GET', 'PUT', 'DELETE']);

/** Decode the JWT payload and check the `exp` claim against the current time. */
function isTokenExpired(token: string): boolean {
  try {
    const payload = JSON.parse(
      atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))
    ) as { exp?: number };
    // Add a 30-second buffer so we refresh slightly before hard expiry
    return typeof payload.exp === 'number'
      ? payload.exp < Math.floor(Date.now() / 1000) + 30
      : true;
  } catch {
    return true; // treat unparseable token as expired
  }
}

/** Attempt to get a fresh ID token using the stored refresh token. Returns true on success. */
async function tryRefreshToken(): Promise<boolean> {
  const refreshToken = typeof window !== 'undefined'
    ? localStorage.getItem('kobo-refresh-token')
    : null;
  if (!refreshToken) return false;

  try {
    const endpoint = `https://cognito-idp.${getRegion()}.amazonaws.com/`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
      },
      body: JSON.stringify({
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        ClientId: COGNITO_CLIENT_ID,
        AuthParameters: { REFRESH_TOKEN: refreshToken },
      }),
    });

    if (!response.ok) return false;

    const data = await response.json();
    const result = data.AuthenticationResult;
    if (!result?.IdToken) return false;

    localStorage.setItem('kobo-id-token', result.IdToken);
    if (result.AccessToken) localStorage.setItem('kobo-access-token', result.AccessToken);
    return true;
  } catch {
    return false;
  }
}

/** One fetch with a timeout. Network and timeout failures become ApiError with a friendly message. */
async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApiError('Request timed out. Please try again.');
    }
    throw new ApiError('Network connection failed. Check your connection and try again.');
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

/** fetchWithTimeout plus retry (exponential backoff 1s, 2s) on 5xx and network errors for idempotent methods. */
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  const method = (init.method ?? 'GET').toUpperCase();
  const attempts = RETRYABLE_METHODS.has(method) ? MAX_ATTEMPTS : 1;

  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetchWithTimeout(url, init);
      if (response.status >= 500 && attempt < attempts) {
        await sleep(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
        continue;
      }
      return response;
    } catch (err) {
      if (attempt >= attempts) throw err;
      await sleep(RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
    }
  }
}

/** Authenticated fetch wrapper. Adds Authorization header and handles token refresh. */
export async function apiRequest<T = unknown>(
  url: string,
  options: RequestOptions = {},
): Promise<T> {
  assertConfig();
  const { method = 'GET', body, skipAuth = false } = options;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (!skipAuth) {
    let token = getIdToken();
    if (!token) {
      signOut();
      throw new ApiError('Not authenticated', 401);
    }

    // If the JWT is already expired (or about to expire), try refreshing
    // BEFORE making the request. This avoids the "Failed to fetch" scenario
    // where API Gateway returns a 401 without CORS headers and the browser
    // misreports it as a network error.
    if (isTokenExpired(token)) {
      const refreshed = await tryRefreshToken();
      if (!refreshed) {
        signOut(); // clears tokens + redirects to /login
        throw new ApiError('Session expired. Please log in again.', 401);
      }
      token = getIdToken()!;
    }

    headers['Authorization'] = `Bearer ${token}`;
  }

  const init = (): RequestInit => ({
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  let response = await fetchWithRetry(url, init());

  // 401 = the token was rejected. Refresh once and retry; sign out only if that fails.
  if (response.status === 401 && !skipAuth) {
    const refreshed = await tryRefreshToken();
    const newToken = refreshed ? getIdToken() : null;
    if (newToken) {
      headers['Authorization'] = `Bearer ${newToken}`;
      response = await fetchWithRetry(url, init());
    }
    if (response.status === 401) {
      signOut();
      throw new ApiError('Session expired. Please log in again.', 401);
    }
  }

  // 403 = authenticated but not allowed. Do not sign the user out.
  if (response.status === 403) {
    throw new ApiError('You are not authorized to perform this action.', 403);
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    const fallback = response.status >= 500
      ? 'Server error. Please try again later.'
      : `Request failed with status ${response.status}`;
    throw new ApiError(
      (errorBody as { error?: string }).error ?? fallback,
      response.status,
    );
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
