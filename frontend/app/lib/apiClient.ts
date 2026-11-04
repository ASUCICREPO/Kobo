'use client';

import { getIdToken, signOut } from './auth';
import { COGNITO_USER_POOL_ID, COGNITO_CLIENT_ID } from '../config/api';

interface RequestOptions {
  method?: string;
  body?: unknown;
  skipAuth?: boolean;
}

/** Attempt to get a fresh ID token using the stored refresh token. Returns true on success. */
async function tryRefreshToken(): Promise<boolean> {
  const refreshToken = typeof window !== 'undefined'
    ? localStorage.getItem('kobo-refresh-token')
    : null;
  if (!refreshToken) return false;

  try {
    const region = COGNITO_USER_POOL_ID.split('_')[0] ?? 'us-west-2';
    const endpoint = `https://cognito-idp.${region}.amazonaws.com/`;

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

/** Authenticated fetch wrapper. Adds Authorization header and handles token refresh. */
export async function apiRequest<T = unknown>(
  url: string,
  options: RequestOptions = {},
): Promise<T> {
  const { method = 'GET', body, skipAuth = false } = options;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  if (!skipAuth) {
    const token = getIdToken();
    if (!token) {
      signOut();
      throw new Error('Not authenticated');
    }
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  if (response.status === 401 || response.status === 403) {
    // Try to refresh the token silently before giving up
    const refreshed = await tryRefreshToken();
    if (refreshed) {
      const newToken = getIdToken();
      if (newToken) {
        headers['Authorization'] = `Bearer ${newToken}`;
        const retryResponse = await fetch(url, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        if (retryResponse.ok) {
          if (retryResponse.status === 204) return undefined as T;
          return retryResponse.json() as Promise<T>;
        }
      }
    }
    signOut();
    throw new Error('Session expired — please log in again');
  }

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    throw new Error(
      (errorBody as { error?: string }).error ??
        `Request failed with status ${response.status}`,
    );
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
