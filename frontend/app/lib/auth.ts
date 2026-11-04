'use client';

import { COGNITO_USER_POOL_ID, COGNITO_CLIENT_ID } from '../config/api';

/** Keys used in localStorage */
const STORAGE_KEYS = {
  idToken:      'kobo-id-token',
  accessToken:  'kobo-access-token',
  refreshToken: 'kobo-refresh-token',
  email:        'kobo-user-email',
} as const;

/** Initiates Cognito USER_PASSWORD_AUTH flow. Returns the ID token on success. */
export async function signIn(email: string, password: string): Promise<string> {
  const endpoint = `https://cognito-idp.${getRegion()}.amazonaws.com/`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.InitiateAuth',
    },
    body: JSON.stringify({
      AuthFlow: 'USER_PASSWORD_AUTH',
      ClientId: COGNITO_CLIENT_ID,
      AuthParameters: { USERNAME: email, PASSWORD: password },
    }),
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.message ?? 'Authentication failed');
  }

  const data   = await response.json();
  const result = data.AuthenticationResult;
  if (!result) throw new Error('Unexpected authentication response');

  localStorage.setItem(STORAGE_KEYS.idToken,      result.IdToken);
  localStorage.setItem(STORAGE_KEYS.accessToken,  result.AccessToken);
  localStorage.setItem(STORAGE_KEYS.refreshToken, result.RefreshToken);
  localStorage.setItem(STORAGE_KEYS.email, email);

  return result.IdToken as string;
}

/**
 * Step 1 of password reset — Cognito sends a 6-digit verification code
 * to the user's email. Call this from the Forgot Password page.
 */
export async function forgotPassword(email: string): Promise<void> {
  const endpoint = `https://cognito-idp.${getRegion()}.amazonaws.com/`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.ForgotPassword',
    },
    body: JSON.stringify({ ClientId: COGNITO_CLIENT_ID, Username: email }),
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.message ?? 'Failed to send verification code');
  }
}

/**
 * Step 2 of password reset — verifies the 6-digit code and sets the
 * new password. Call this from the Verify page.
 */
export async function confirmForgotPassword(
  email: string,
  confirmationCode: string,
  newPassword: string,
): Promise<void> {
  const endpoint = `https://cognito-idp.${getRegion()}.amazonaws.com/`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': 'AWSCognitoIdentityProviderService.ConfirmForgotPassword',
    },
    body: JSON.stringify({
      ClientId:         COGNITO_CLIENT_ID,
      Username:         email,
      ConfirmationCode: confirmationCode,
      Password:         newPassword,
    }),
  });

  if (!response.ok) {
    const err = await response.json();
    throw new Error(err.message ?? 'Failed to reset password');
  }
}

/** Returns the stored ID token, or null if not authenticated. */
export function getIdToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(STORAGE_KEYS.idToken);
}

/** Returns the stored Access token (used for Cognito GetUser etc.), or null. */
export function getAccessToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(STORAGE_KEYS.accessToken);
}

/** Returns the stored user email. */
export function getEmail(): string {
  if (typeof window === 'undefined') return '';
  return localStorage.getItem(STORAGE_KEYS.email) ?? '';
}

/** Clears all auth tokens and redirects to login. */
export function signOut(): void {
  Object.values(STORAGE_KEYS).forEach(key => localStorage.removeItem(key));
  window.location.href = '/login';
}

/** True if there is a stored token (basic check — no expiry validation). */
export function isAuthenticated(): boolean {
  return !!getIdToken();
}

/** Derive region from User Pool ID (format: region_xxx). */
function getRegion(): string {
  return COGNITO_USER_POOL_ID.split('_')[0] ?? 'us-west-2';
}
