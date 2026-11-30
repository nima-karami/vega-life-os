import type { OauthConnectionRow } from "@vega/shared";
import type { Firestore } from "firebase-admin/firestore";
import { AppError } from "../../core/errors";
import type { AccessTokenResolver } from "../access-tokens/grant";
import { hashAccessToken } from "../access-tokens/token-codec";
import { shouldStampLastUsed } from "../access-tokens/token-store";
import { removeConnectionTokens } from "./cleanup";
import {
  buildRevocation,
  isPast,
  OAUTH_CONNECTIONS,
  OAUTH_TOKENS,
  type StoredConnection,
  type StoredToken,
  toIso,
} from "./stored-rows";
import { OAUTH_ACCESS_PREFIX } from "./token-codec";

function isUsableAccessToken(
  stored: StoredToken | undefined,
  nowMs: number,
): stored is StoredToken {
  return stored?.kind === "access" && !isPast(stored.expiresAt, nowMs);
}

/** `resource` is this server's MCP URL: a token minted for any other resource is refused. */
export function createOauthTokenResolver(
  firestore: Firestore,
  resource: string,
  now: () => number = Date.now,
): AccessTokenResolver {
  return async (token) => {
    if (!token.startsWith(OAUTH_ACCESS_PREFIX)) return null;
    const nowMs = now();
    const tokenSnapshot = await firestore
      .collection(OAUTH_TOKENS)
      .doc(hashAccessToken(token))
      .get();
    const storedToken = tokenSnapshot.data() as StoredToken | undefined;
    if (!isUsableAccessToken(storedToken, nowMs)) return null;

    const connectionRef = firestore.collection(OAUTH_CONNECTIONS).doc(storedToken.connectionId);
    const connection = (await connectionRef.get()).data() as StoredConnection | undefined;
    if (!connection || connection.revokedAt !== null || connection.resource !== resource) {
      return null;
    }
    if (shouldStampLastUsed(connection.lastUsedAt, nowMs)) {
      connectionRef.update({ lastUsedAt: toIso(nowMs) }).catch(() => {
        console.error("lastUsedAt update failed");
      });
    }
    return {
      uid: connection.uid,
      tokenId: connection.id,
      scope: connection.scope,
      timeZone: connection.timeZone,
    };
  };
}

function toConnectionRow(stored: StoredConnection): OauthConnectionRow {
  return {
    id: stored.id,
    clientName: stored.clientName,
    clientHost: new URL(stored.clientId).host,
    scope: stored.scope,
    createdAt: stored.createdAt,
    lastUsedAt: stored.lastUsedAt,
  };
}

export async function listConnections(
  firestore: Firestore,
  uid: string,
): Promise<OauthConnectionRow[]> {
  const snapshot = await firestore
    .collection(OAUTH_CONNECTIONS)
    .where("uid", "==", uid)
    .where("revokedAt", "==", null)
    .get();
  return snapshot.docs
    .map((doc) => doc.data() as StoredConnection)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .map(toConnectionRow);
}

/** Every token of a connection is checked against it on use, so this one write kills them all. */
export async function revokeConnection(
  firestore: Firestore,
  uid: string,
  id: string,
  nowMs: number,
): Promise<void> {
  const connectionRef = firestore.collection(OAUTH_CONNECTIONS).doc(id);
  const stored = (await connectionRef.get()).data() as StoredConnection | undefined;
  if (!stored || stored.uid !== uid || stored.revokedAt !== null) {
    throw new AppError("NOT_FOUND", "connection not found");
  }
  await connectionRef.update(buildRevocation(nowMs));
  await removeConnectionTokens(firestore, [id]).catch(() => {
    console.error("tokens of a revoked connection could not be removed");
  });
}
