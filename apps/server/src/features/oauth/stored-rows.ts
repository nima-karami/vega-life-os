import type { AccessTokenScope } from "@vega/shared";

export const OAUTH_REQUESTS = "oauthRequests";
export const OAUTH_CODES = "oauthCodes";
export const OAUTH_CONNECTIONS = "oauthConnections";
export const OAUTH_TOKENS = "oauthTokens";

export const REQUEST_LIFETIME_MS = 10 * 60 * 1000;
export const CODE_LIFETIME_MS = 60 * 1000;
export const ACCESS_LIFETIME_MS = 60 * 60 * 1000;
export const REFRESH_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
export const ROTATION_GRACE_MS = 10 * 1000;

export type StoredRequest = {
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  requestedScope: AccessTokenScope;
  state: string;
  createdAt: string;
  expiresAt: string;
};

export type StoredCode = {
  uid: string;
  connectionId: string;
  clientId: string;
  codeChallenge: string;
  redirectUri: string;
  resource: string;
  expiresAt: string;
  usedAt: string | null;
};

export type StoredConnection = {
  id: string;
  uid: string;
  clientId: string;
  clientName: string;
  scope: AccessTokenScope;
  timeZone: string;
  resource: string;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

export type StoredToken = {
  connectionId: string;
  kind: "access" | "refresh";
  expiresAt: string;
  rotatedAt: string | null;
  successorSeed: string | null;
};

export function toIso(timeMs: number): string {
  return new Date(timeMs).toISOString();
}

export function isPast(iso: string, nowMs: number): boolean {
  return Date.parse(iso) <= nowMs;
}
