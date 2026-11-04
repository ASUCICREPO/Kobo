/**
 * API configuration — reads from environment variables set after CDK deploy.
 * Values are printed as CfnOutputs: ApiUrl, UserPoolId, UserPoolClientId.
 */

export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001';

export const COGNITO_USER_POOL_ID =
  process.env.NEXT_PUBLIC_COGNITO_USER_POOL_ID ?? '';

export const COGNITO_CLIENT_ID =
  process.env.NEXT_PUBLIC_COGNITO_CLIENT_ID ?? '';

export const ENDPOINTS = {
  documents:  `${API_BASE_URL}/documents`,
  uploadUrl:  `${API_BASE_URL}/documents/upload-url`,
  document: (id: string) => `${API_BASE_URL}/documents/${encodeURIComponent(id)}`,
  sync:       `${API_BASE_URL}/sync`,
  syncStatus: `${API_BASE_URL}/sync/status`,  // GET with no params → latest sync; GET ?jobId=xxx → specific job
  retrieve:   `${API_BASE_URL}/retrieve`,
  settings:   `${API_BASE_URL}/settings`,
} as const;
