import type { AccessTokenScope } from "@vega/shared";
import { isSameResource } from "./authorization-server";
import { isPkceVerifierValid } from "./pkce";
import {
  isPast,
  ROTATION_GRACE_MS,
  type StoredCode,
  type StoredConnection,
  type StoredToken,
} from "./stored-rows";

export type CodeExchangeInput = {
  code: string;
  codeVerifier: string;
  clientId: string;
  redirectUri: string | null;
  resource: string | null;
};

export type RefreshInput = {
  refreshToken: string;
  clientId: string | null;
  resource: string | null;
};

/** `revoke` means the grant was replayed: the whole connection dies with the request. */
export type CodeVerdict =
  | { action: "reject" }
  | { action: "revoke" }
  | { action: "issue"; scope: AccessTokenScope };

export type RefreshVerdict =
  | { action: "reject" }
  | { action: "revoke" }
  | { action: "replay"; scope: AccessTokenScope; seed: string; rotatedAtMs: number }
  | { action: "rotate"; scope: AccessTokenScope };

const REJECT = { action: "reject" } as const;
const REVOKE = { action: "revoke" } as const;

function isLive(connection: StoredConnection | undefined): connection is StoredConnection {
  return connection !== undefined && connection.revokedAt === null;
}

function isResourceMatched(sent: string | null, bound: string): boolean {
  return sent === null || isSameResource(sent, bound);
}

function isCodeBindingMatched(stored: StoredCode, input: CodeExchangeInput): boolean {
  return (
    input.clientId === stored.clientId &&
    (input.redirectUri === null || input.redirectUri === stored.redirectUri) &&
    isResourceMatched(input.resource, stored.resource) &&
    isPkceVerifierValid(input.codeVerifier, stored.codeChallenge)
  );
}

export function judgeCodeExchange(
  stored: StoredCode | undefined,
  connection: StoredConnection | undefined,
  input: CodeExchangeInput,
  nowMs: number,
): CodeVerdict {
  if (!stored || !isLive(connection)) return REJECT;
  if (stored.usedAt !== null) return REVOKE;
  if (isPast(stored.expiresAt, nowMs) || !isCodeBindingMatched(stored, input)) return REJECT;
  return { action: "issue", scope: connection.scope };
}

function isRefreshBindingMatched(connection: StoredConnection, input: RefreshInput): boolean {
  return (
    (input.clientId === null || input.clientId === connection.clientId) &&
    isResourceMatched(input.resource, connection.resource)
  );
}

function judgeRetiredToken(
  stored: StoredToken,
  rotatedAt: string,
  scope: AccessTokenScope,
  nowMs: number,
): RefreshVerdict {
  const rotatedAtMs = Date.parse(rotatedAt);
  const isInsideGrace = nowMs - rotatedAtMs <= ROTATION_GRACE_MS;
  if (!isInsideGrace || stored.successorSeed === null) return REVOKE;
  return { action: "replay", scope, seed: stored.successorSeed, rotatedAtMs };
}

export function judgeRefresh(
  stored: StoredToken | undefined,
  connection: StoredConnection | undefined,
  input: RefreshInput,
  nowMs: number,
): RefreshVerdict {
  if (stored?.kind !== "refresh" || !isLive(connection)) return REJECT;
  if (!isRefreshBindingMatched(connection, input)) return REJECT;
  if (stored.rotatedAt !== null) {
    return judgeRetiredToken(stored, stored.rotatedAt, connection.scope, nowMs);
  }
  if (isPast(stored.expiresAt, nowMs)) return REJECT;
  return { action: "rotate", scope: connection.scope };
}
