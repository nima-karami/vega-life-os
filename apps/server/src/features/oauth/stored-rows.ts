import type { AccessTokenScope } from "@vega/shared";
import { Timestamp } from "firebase-admin/firestore";

export const OAUTH_REQUESTS = "oauthRequests";
export const OAUTH_CODES = "oauthCodes";
export const OAUTH_CONNECTIONS = "oauthConnections";
export const OAUTH_TOKENS = "oauthTokens";

export const REQUEST_LIFETIME_MS = 10 * 60 * 1000;
export const CODE_LIFETIME_MS = 60 * 1000;
export const ACCESS_LIFETIME_MS = 60 * 60 * 1000;
export const REFRESH_LIFETIME_MS = 90 * 24 * 60 * 60 * 1000;
/** A client that lost a token response may ask again this long and get the same pair. */
export const REPLAY_GRACE_MS = 10 * 1000;
/** A used code outlives its expiry so a late replay is still recognised and revokes. */
export const CODE_RETENTION_MS = 60 * 60 * 1000;
export const REVOKED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Every row carries `purgeAt`, a real timestamp. The server's sweep deletes rows past it, and
 * a Firestore TTL policy on the field does the same without the server (ADR 0007).
 */
type Purgeable = { purgeAt: Timestamp | null };

export function toPurgeAt(timeMs: number): Timestamp {
  return Timestamp.fromMillis(timeMs);
}

export type StoredRequest = Purgeable & {
  clientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  requestedScope: AccessTokenScope;
  state: string | null;
  createdAt: string;
  expiresAt: string;
};

export type StoredCode = Purgeable & {
  uid: string;
  connectionId: string;
  clientId: string;
  codeChallenge: string;
  redirectUri: string;
  resource: string;
  expiresAt: string;
  usedAt: string | null;
  successorSeed: string | null;
};

export type StoredConnection = Purgeable & {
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

export type StoredToken = Purgeable & {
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

/** What a revoke writes: the mark every token check reads, and when the row may be deleted. */
export function buildRevocation(nowMs: number) {
  return { revokedAt: toIso(nowMs), purgeAt: toPurgeAt(nowMs + REVOKED_RETENTION_MS) };
}
