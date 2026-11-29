import type { AccessTokenScope } from "@vega/shared";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { hashAccessToken } from "../access-tokens/token-codec";
import {
  type CodeExchangeInput,
  judgeCodeExchange,
  judgeRefresh,
  type RefreshInput,
} from "./grant-rules";
import {
  ACCESS_LIFETIME_MS,
  OAUTH_CODES,
  OAUTH_CONNECTIONS,
  OAUTH_TOKENS,
  REFRESH_LIFETIME_MS,
  type StoredCode,
  type StoredConnection,
  type StoredToken,
  toIso,
} from "./stored-rows";
import {
  deriveSuccessorPair,
  generateRotationSeed,
  generateTokenPair,
  type TokenPair,
} from "./token-codec";

export type TokenResponse = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

function formatScope(scope: AccessTokenScope): string {
  return scope === "write" ? "read write" : "read";
}

function buildTokenResponse(
  pair: TokenPair,
  scope: AccessTokenScope,
  accessLifetimeMs: number,
): TokenResponse {
  return {
    access_token: pair.accessToken,
    token_type: "Bearer",
    expires_in: Math.max(0, Math.floor(accessLifetimeMs / 1000)),
    refresh_token: pair.refreshToken,
    scope: formatScope(scope),
  };
}

function storeTokenPair(
  firestore: Firestore,
  transaction: Transaction,
  connectionId: string,
  pair: TokenPair,
  nowMs: number,
): void {
  const tokens = firestore.collection(OAUTH_TOKENS);
  const unrotated = { connectionId, rotatedAt: null, successorSeed: null };
  const access: StoredToken = {
    ...unrotated,
    kind: "access",
    expiresAt: toIso(nowMs + ACCESS_LIFETIME_MS),
  };
  const refresh: StoredToken = {
    ...unrotated,
    kind: "refresh",
    expiresAt: toIso(nowMs + REFRESH_LIFETIME_MS),
  };
  transaction.create(tokens.doc(hashAccessToken(pair.accessToken)), access);
  transaction.create(tokens.doc(hashAccessToken(pair.refreshToken)), refresh);
}

/** Null is `invalid_grant`: nothing was issued, and a replayed code has revoked its connection. */
export function exchangeAuthorizationCode(
  firestore: Firestore,
  input: CodeExchangeInput,
  nowMs: number,
): Promise<TokenResponse | null> {
  const codeRef = firestore.collection(OAUTH_CODES).doc(hashAccessToken(input.code));
  const connections = firestore.collection(OAUTH_CONNECTIONS);

  return firestore.runTransaction(async (transaction) => {
    const stored = (await transaction.get(codeRef)).data() as StoredCode | undefined;
    if (!stored) return null;
    const connectionRef = connections.doc(stored.connectionId);
    const connection = (await transaction.get(connectionRef)).data() as
      | StoredConnection
      | undefined;

    const verdict = judgeCodeExchange(stored, connection, input, nowMs);
    if (verdict.action === "reject") return null;
    if (verdict.action === "revoke") {
      transaction.update(connectionRef, { revokedAt: toIso(nowMs) });
      console.warn({ event: "oauth_code_replayed", connectionId: stored.connectionId });
      return null;
    }

    const pair = generateTokenPair();
    transaction.update(codeRef, { usedAt: toIso(nowMs) });
    storeTokenPair(firestore, transaction, stored.connectionId, pair, nowMs);
    return buildTokenResponse(pair, verdict.scope, ACCESS_LIFETIME_MS);
  });
}

/** Null is `invalid_grant`. A retired token outside the grace window revokes its connection. */
export function rotateRefreshToken(
  firestore: Firestore,
  input: RefreshInput,
  nowMs: number,
): Promise<TokenResponse | null> {
  const tokenRef = firestore.collection(OAUTH_TOKENS).doc(hashAccessToken(input.refreshToken));
  const connections = firestore.collection(OAUTH_CONNECTIONS);

  return firestore.runTransaction(async (transaction) => {
    const stored = (await transaction.get(tokenRef)).data() as StoredToken | undefined;
    if (!stored) return null;
    const connectionRef = connections.doc(stored.connectionId);
    const connection = (await transaction.get(connectionRef)).data() as
      | StoredConnection
      | undefined;

    const verdict = judgeRefresh(stored, connection, input, nowMs);
    if (verdict.action === "reject") return null;
    if (verdict.action === "revoke") {
      transaction.update(connectionRef, { revokedAt: toIso(nowMs) });
      console.warn({ event: "oauth_refresh_replayed", connectionId: stored.connectionId });
      return null;
    }
    if (verdict.action === "replay") {
      const issuedPair = deriveSuccessorPair(input.refreshToken, verdict.seed);
      const remainingMs = verdict.rotatedAtMs + ACCESS_LIFETIME_MS - nowMs;
      return buildTokenResponse(issuedPair, verdict.scope, remainingMs);
    }

    const seed = generateRotationSeed();
    const pair = deriveSuccessorPair(input.refreshToken, seed);
    transaction.update(tokenRef, { rotatedAt: toIso(nowMs), successorSeed: seed });
    storeTokenPair(firestore, transaction, stored.connectionId, pair, nowMs);
    return buildTokenResponse(pair, verdict.scope, ACCESS_LIFETIME_MS);
  });
}
