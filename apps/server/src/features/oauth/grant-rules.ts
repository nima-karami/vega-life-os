import type { AccessTokenScope } from "@vega/shared";
import { isSameResource } from "./authorization-server";
import { isPkceVerifierValid } from "./pkce";
import {
  isPast,
  REPLAY_GRACE_MS,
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

/**
 * `replay`: the same caller asking again inside the grace window, answered with the pair it
 * was already given. `revoke`: a grant that came back after the window, which takes the whole
 * connection down. Neither is reachable without first passing every binding check.
 */
export type GrantVerdict =
  | { action: "reject" }
  | { action: "revoke" }
  | { action: "replay"; scope: AccessTokenScope; seed: string; issuedAtMs: number }
  | { action: "issue"; scope: AccessTokenScope };

const REJECT = { action: "reject" } as const;
const REVOKE = { action: "revoke" } as const;

function isLive(connection: StoredConnection | undefined): connection is StoredConnection {
  return connection !== undefined && connection.revokedAt === null;
}

function isResourceMatched(sent: string | null, bound: string): boolean {
  return sent === null || isSameResource(sent, bound);
}

function judgeSpentGrant(
  spentAt: string,
  seed: string | null | undefined,
  scope: AccessTokenScope,
  nowMs: number,
): GrantVerdict {
  const issuedAtMs = Date.parse(spentAt);
  const isInsideGrace = nowMs - issuedAtMs <= REPLAY_GRACE_MS;
  if (!isInsideGrace || !seed) return REVOKE;
  return { action: "replay", scope, seed, issuedAtMs };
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
): GrantVerdict {
  if (!stored || !isLive(connection)) return REJECT;
  if (!isCodeBindingMatched(stored, input)) return REJECT;
  if (stored.usedAt !== null) {
    return judgeSpentGrant(stored.usedAt, stored.successorSeed, connection.scope, nowMs);
  }
  if (isPast(stored.expiresAt, nowMs)) return REJECT;
  return { action: "issue", scope: connection.scope };
}

function isRefreshBindingMatched(connection: StoredConnection, input: RefreshInput): boolean {
  return (
    (input.clientId === null || input.clientId === connection.clientId) &&
    isResourceMatched(input.resource, connection.resource)
  );
}

export function judgeRefresh(
  stored: StoredToken | undefined,
  connection: StoredConnection | undefined,
  input: RefreshInput,
  nowMs: number,
): GrantVerdict {
  if (stored?.kind !== "refresh" || !isLive(connection)) return REJECT;
  if (!isRefreshBindingMatched(connection, input)) return REJECT;
  if (stored.rotatedAt !== null) {
    return judgeSpentGrant(stored.rotatedAt, stored.successorSeed, connection.scope, nowMs);
  }
  if (isPast(stored.expiresAt, nowMs)) return REJECT;
  return { action: "issue", scope: connection.scope };
}
