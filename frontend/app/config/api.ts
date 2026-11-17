/**
 * API configuration - reads from environment variables set after CDK deploy.
 * Values are printed as CfnOutputs: ApiUrl, UserPoolId, UserPoolClientId.
 *
 * NEXT_PUBLIC_* values are inlined at build time, so a missing value cannot be
 * fixed at runtime. Call assertConfig() before using them so a bad deploy fails
 * with a clear message instead of calling the wrong URL.
 */
export const API_BASE_URL =
  (process.env.NEXT_PUBLIC_API_URL ?? '').replace(/\/+$/, '');
export const COGNITO_USER_POOL_ID =
  process.env.NEXT_PUBLIC_COGNITO_USER_POOL_ID ?? '';
export const COGNITO_CLIENT_ID =
  process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID ?? '';

/** Throws if any required NEXT_PUBLIC_* variable is missing or malformed. */
export function assertConfig(): void {
  const missing: string[] = [];
  if (!API_BASE_URL) missing.push('NEXT_PUBLIC_API_URL');
  if (!COGNITO_USER_POOL_ID) missing.push('NEXT_PUBLIC_COGNITO_USER_POOL_ID');
  if (!COGNITO_CLIENT_ID) missing.push('NEXT_PUBLIC_COGNITO_CLIENT_ID');
  if (missing.length > 0) {
    throw new Error(`App is misconfigured. Missing: ${missing.join(', ')}`);
  }
  if (!COGNITO_USER_POOL_ID.includes('_')) {
    throw new Error('NEXT_PUBLIC_COGNITO_USER_POOL_ID is malformed (expected "<region>_<id>")');
  }
}

/** AWS region derived from the User Pool ID (format: region_xxxx). */
export function getRegion(): string {
  assertConfig();
  return COGNITO_USER_POOL_ID.split('_')[0];
}

export const ENDPOINTS = {
  documents:  `${API_BASE_URL}/documents`,
  uploadUrl:  `${API_BASE_URL}/documents/upload-url`,
  document: (id: string) => `${API_BASE_URL}/documents/${encodeURIComponent(id)}`,
  sync:       `${API_BASE_URL}/sync`,
  syncStatus: `${API_BASE_URL}/sync/status`,  // GET with no params -> latest sync; GET ?jobId=xxx -> specific job
  retrieve:   `${API_BASE_URL}/retrieve`,
  settings:   `${API_BASE_URL}/settings`,
} as const;
