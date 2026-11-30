import type { AccessTokenScope } from "@vega/shared";
import type { DocumentReference, Firestore, Transaction } from "firebase-admin/firestore";
import { hashAccessToken } from "../access-tokens/token-codec";
import {
  type CodeExchangeInput,
  type GrantVerdict,
  judgeCodeExchange,
  judgeRefresh,
  type RefreshInput,
} from "./grant-rules";
import {
  ACCESS_LIFETIME_MS,
  buildRevocation,
  OAUTH_CODES,
  OAUTH_CONNECTIONS,
  OAUTH_TOKENS,
  REFRESH_LIFETIME_MS,
  type StoredCode,
  type StoredConnection,
  type StoredToken,
  toIso,
  toPurgeAt,
} from "./stored-rows";
import { deriveSuccessorPair, generateRotationSeed, type TokenPair } from "./token-codec";

export type TokenResponse = {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
};

/** The code or refresh token being spent, and the field that records when it was. */
type SpentGrant = {
  ref: DocumentReference;
  secret: string;
  spentField: "usedAt" | "rotatedAt";
  connectionId: string;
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
  const accessExpiryMs = nowMs + ACCESS_LIFETIME_MS;
  const refreshExpiryMs = nowMs + REFRESH_LIFETIME_MS;
  const unrotated = { connectionId, rotatedAt: null, successorSeed: null };
  const access: StoredToken = {
    ...unrotated,
    kind: "access",
    expiresAt: toIso(accessExpiryMs),
    purgeAt: toPurgeAt(accessExpiryMs),
  };
  const refresh: StoredToken = {
    ...unrotated,
    kind: "refresh",
    expiresAt: toIso(refreshExpiryMs),
    purgeAt: toPurgeAt(refreshExpiryMs),
  };
  transaction.create(tokens.doc(hashAccessToken(pair.accessToken)), access);
  transaction.create(tokens.doc(hashAccessToken(pair.refreshToken)), refresh);
}

/**
 * The pair a grant buys is derived from the grant itself and a stored seed, so a replay
 * inside the grace window gets the same pair back and no plaintext token is ever stored.
 */
function settleGrant(
  firestore: Firestore,
  transaction: Transaction,
  grant: SpentGrant,
  verdict: GrantVerdict,
  nowMs: number,
): TokenResponse | null {
  if (verdict.action === "reject") return null;
  if (verdict.action === "revoke") {
    const connectionRef = firestore.collection(OAUTH_CONNECTIONS).doc(grant.connectionId);
    transaction.update(connectionRef, buildRevocation(nowMs));
    console.warn({ event: "oauth_grant_replayed", connectionId: grant.connectionId });
    return null;
  }
  if (verdict.action === "replay") {
    const issuedPair = deriveSuccessorPair(grant.secret, verdict.seed);
    const remainingMs = verdict.issuedAtMs + ACCESS_LIFETIME_MS - nowMs;
    return buildTokenResponse(issuedPair, verdict.scope, remainingMs);
  }
  const seed = generateRotationSeed();
  const pair = deriveSuccessorPair(grant.secret, seed);
  transaction.update(grant.ref, { [grant.spentField]: toIso(nowMs), successorSeed: seed });
  storeTokenPair(firestore, transaction, grant.connectionId, pair, nowMs);
  return buildTokenResponse(pair, verdict.scope, ACCESS_LIFETIME_MS);
}

async function readConnection(
  firestore: Firestore,
  transaction: Transaction,
  connectionId: string,
): Promise<StoredConnection | undefined> {
  const connectionRef = firestore.collection(OAUTH_CONNECTIONS).doc(connectionId);
  return (await transaction.get(connectionRef)).data() as StoredConnection | undefined;
}

/** Null is `invalid_grant`: nothing new was issued. */
export function exchangeAuthorizationCode(
  firestore: Firestore,
  input: CodeExchangeInput,
  nowMs: number,
): Promise<TokenResponse | null> {
  const codeRef = firestore.collection(OAUTH_CODES).doc(hashAccessToken(input.code));

  return firestore.runTransaction(async (transaction) => {
    const stored = (await transaction.get(codeRef)).data() as StoredCode | undefined;
    if (!stored) return null;
    const connection = await readConnection(firestore, transaction, stored.connectionId);
    const grant: SpentGrant = {
      ref: codeRef,
      secret: input.code,
      spentField: "usedAt",
      connectionId: stored.connectionId,
    };
    const verdict = judgeCodeExchange(stored, connection, input, nowMs);
    return settleGrant(firestore, transaction, grant, verdict, nowMs);
  });
}

/** Null is `invalid_grant`: nothing new was issued. */
export function rotateRefreshToken(
  firestore: Firestore,
  input: RefreshInput,
  nowMs: number,
): Promise<TokenResponse | null> {
  const tokenRef = firestore.collection(OAUTH_TOKENS).doc(hashAccessToken(input.refreshToken));

  return firestore.runTransaction(async (transaction) => {
    const stored = (await transaction.get(tokenRef)).data() as StoredToken | undefined;
    if (!stored) return null;
    const connection = await readConnection(firestore, transaction, stored.connectionId);
    const grant: SpentGrant = {
      ref: tokenRef,
      secret: input.refreshToken,
      spentField: "rotatedAt",
      connectionId: stored.connectionId,
    };
    const verdict = judgeRefresh(stored, connection, input, nowMs);
    return settleGrant(firestore, transaction, grant, verdict, nowMs);
  });
}
