'use client';

import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { getIdToken, getAccessToken } from '../lib/auth';
import { API_BASE_URL, COGNITO_USER_POOL_ID } from '../config/api';

interface UserContextValue {
  displayName: string;
  email: string;
  organization: string;
  setDisplayName: (name: string) => void;
  setOrganization: (org: string) => void;
}

const UserContext = createContext<UserContextValue>({
  displayName: '',
  email: '',
  organization: '',
  setDisplayName: () => {},
  setOrganization: () => {},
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

/** Derive AWS region from User Pool ID (format: region_xxxx). */
function regionFromPoolId(): string {
  return COGNITO_USER_POOL_ID.split('_')[0] || 'us-west-2';
}

export function UserProvider({ children }: { children: ReactNode }) {
  const [displayName, setDisplayNameState] = useState('');
  const [email, setEmail]                   = useState('');
  const [organization, setOrganizationState] = useState('');

  useEffect(() => {
    const idToken = getIdToken();
    if (!idToken) return;

    // ── Step 1: Decode the Cognito ID token for immediate render ──────────
    // The JWT is signed by Cognito and cannot be tampered with.
    // It always contains `email`. It may contain `name` if set as a Cognito attribute.
    const claims = decodeJwtClaims(idToken);
    const jwtEmail = claims['email'] ?? '';
    if (jwtEmail) setEmail(jwtEmail);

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
      const cognitoEndpoint = `https://cognito-idp.${regionFromPoolId()}.amazonaws.com/`;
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

    // ── Step 3: Fetch from the settings API — DynamoDB is source of truth ─
    // This is where the user's saved fullName, email, and organization live.
    // It always wins and overwrites anything from JWT/Cognito.
    fetch(`${API_BASE_URL}/settings`, {
      headers: { Authorization: `Bearer ${idToken}` },
    })
      .then(r => r.ok ? r.json() : null)
      .then((data: { settings?: { fullName?: string; email?: string; organization?: string } } | null) => {
        const s = data?.settings;
        if (s?.fullName)    setDisplayNameState(s.fullName);
        if (s?.email)       setEmail(s.email);
        if (s?.organization) setOrganizationState(s.organization);
      })
      .catch(() => {}); // silent — JWT / Cognito fallback is good enough
  }, []);

  /**
   * Called after the user saves their profile.
   * Updates React state only — no localStorage write for profile data.
   * (Auth tokens still live in localStorage — that's unavoidable for a browser SPA.)
   */
  const setDisplayName = (name: string) => setDisplayNameState(name);
  const setOrganization = (org: string) => setOrganizationState(org);

  return (
    <UserContext.Provider value={{ displayName, email, organization, setDisplayName, setOrganization }}>
      {children}
    </UserContext.Provider>
  );
}

export function useUser() {
  return useContext(UserContext);
}
