'use client';

import { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { getIdToken, getAccessToken } from '../lib/auth';
import { apiRequest } from '../lib/apiClient';
import { ENDPOINTS, getRegion } from '../config/api';

interface UserContextValue {
  displayName: string;
  email: string;
  setDisplayName: (name: string) => void;
  /** Re-read the signed-in user. Call after login, because this provider outlives page navigation. */
  refreshUser: () => void;
}

const UserContext = createContext<UserContextValue>({
  displayName: '',
  email: '',
  setDisplayName: () => {},
  refreshUser: () => {},
});

/** Decode the JWT payload — no library needed, just base64. */
function decodeJwtClaims(token: string): Record<string, string> {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(payload));
  } catch {
    return {};
  }
}

/** Turn an email like "harsh.tita@asu.edu" into "Harsh Tita". */
function nameFromEmail(email: string): string {
  return email
    .split('@')[0]
    .replace(/[._-]/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase());
}

export function UserProvider({ children }: { children: ReactNode }) {
  const [displayName, setDisplayNameState] = useState('');
  const [email, setEmail]                   = useState('');

  const refreshUser = useCallback(() => {
    const idToken = getIdToken();
    if (!idToken) return;

    // ── Step 1: Decode the Cognito ID token for immediate render ──────────
    // The JWT is signed by Cognito and cannot be tampered with.
    // It always contains `email`. It may contain `name` if set as a Cognito attribute.
    const claims = decodeJwtClaims(idToken);
    const jwtEmail = claims['email'] ?? '';
    setEmail(jwtEmail);

    if (claims['name']) {
      // Cognito user has a `name` attribute set — use it directly.
      setDisplayNameState(claims['name']);
    } else if (jwtEmail) {
      // Derive a readable name from the email as a placeholder until API responds.
      setDisplayNameState(nameFromEmail(jwtEmail));
    }

    // ── Step 2 (optional): Call Cognito GetUser for any extra attributes ──
    // Uses the AccessToken (not the IdToken) to fetch live Cognito attributes.
    // This is useful if the Cognito user has `name`, `given_name`, etc. set.
    const accessToken = getAccessToken();
    if (accessToken) {
      let cognitoEndpoint = '';
      try {
        cognitoEndpoint = `https://cognito-idp.${getRegion()}.amazonaws.com/`;
      } catch {
        // misconfigured env - the JWT fallback above is still shown
      }
      if (cognitoEndpoint) {
        fetch(cognitoEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-amz-json-1.1',
            'X-Amz-Target': 'AWSCognitoIdentityProviderService.GetUser',
          },
          body: JSON.stringify({ AccessToken: accessToken }),
        })
          .then(r => r.ok ? r.json() : null)
          .then((data: { UserAttributes?: { Name: string; Value: string }[] } | null) => {
            const attrs: Record<string, string> = {};
            (data?.UserAttributes ?? []).forEach(a => { attrs[a.Name] = a.Value; });
            if (attrs['email']) setEmail(attrs['email']);
            if (attrs['name']) setDisplayNameState(attrs['name']);
            // given_name + family_name fallback
            else if (attrs['given_name'] || attrs['family_name']) {
              setDisplayNameState(`${attrs['given_name'] ?? ''} ${attrs['family_name'] ?? ''}`.trim());
            }
          })
          .catch(() => {}); // silent — JWT fallback is sufficient
      }
    }

    // ── Step 3: Fetch from the settings API — DynamoDB is source of truth ─
    // This is where the user's saved fullName and email live.
    // It always wins and overwrites anything from JWT/Cognito.
    // apiRequest refreshes an expired token first, unlike a bare fetch.
    apiRequest<{ settings?: { fullName?: string; email?: string } }>(ENDPOINTS.settings)
      .then(data => {
        const s = data?.settings;
        if (s?.fullName) setDisplayNameState(s.fullName);
        if (s?.email)    setEmail(s.email);
      })
      .catch(() => {}); // silent — JWT / Cognito fallback is good enough
  }, []);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- initial load from localStorage/API after mount
  useEffect(() => { refreshUser(); }, [refreshUser]);

  /**
   * Called after the user saves their profile.
   * Updates React state only — no localStorage write for profile data.
   * (Auth tokens still live in localStorage — that's unavoidable for a browser SPA.)
   */
  const setDisplayName = (name: string) => setDisplayNameState(name);

  return (
    <UserContext.Provider value={{ displayName, email, setDisplayName, refreshUser }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  return useContext(UserContext);
}
