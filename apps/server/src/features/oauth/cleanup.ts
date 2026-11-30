import type { Firestore, Query } from "firebase-admin/firestore";
import {
  CODE_RETENTION_MS,
  OAUTH_CODES,
  OAUTH_CONNECTIONS,
  OAUTH_REQUESTS,
  OAUTH_TOKENS,
  REVOKED_RETENTION_MS,
  toIso,
} from "./stored-rows";

const SWEEP_INTERVAL_MS = 10 * 60 * 1000;
const SWEEP_BATCH_SIZE = 300;
const SWEEP_BATCH_LIMIT = 10;

async function removePurgeableRows(firestore: Firestore, expired: Query): Promise<number> {
  let removedCount = 0;
  for (let batchIndex = 0; batchIndex < SWEEP_BATCH_LIMIT; batchIndex += 1) {
    const purgeable = await expired.limit(SWEEP_BATCH_SIZE).get();
    if (purgeable.empty) break;
    const batch = firestore.batch();
    for (const doc of purgeable.docs) batch.delete(doc.ref);
    await batch.commit();
    removedCount += purgeable.size;
    if (purgeable.size < SWEEP_BATCH_SIZE) break;
  }
  return removedCount;
}

// Query the original expiry fields so rows from before Firestore TTL are collected too.
export async function removeExpiredOauthRows(firestore: Firestore, nowMs: number): Promise<number> {
  let removedCount = 0;
  const expiredQueries = [
    firestore.collection(OAUTH_REQUESTS).where("expiresAt", "<=", toIso(nowMs)),
    firestore.collection(OAUTH_CODES).where("expiresAt", "<=", toIso(nowMs - CODE_RETENTION_MS)),
    firestore.collection(OAUTH_TOKENS).where("expiresAt", "<=", toIso(nowMs)),
    firestore
      .collection(OAUTH_CONNECTIONS)
      .where("revokedAt", "<=", toIso(nowMs - REVOKED_RETENTION_MS)),
  ];
  for (const expired of expiredQueries) {
    removedCount += await removePurgeableRows(firestore, expired);
  }
  return removedCount;
}

/** A revoked connection's tokens are already dead; this only stops them lingering as rows. */
export async function removeConnectionTokens(
  firestore: Firestore,
  connectionIds: readonly string[],
): Promise<void> {
  for (const connectionId of connectionIds) {
    const tokens = firestore.collection(OAUTH_TOKENS).where("connectionId", "==", connectionId);
    await removePurgeableRows(firestore, tokens);
  }
}

/** Runs the sweep at most once per interval per instance, off the request path. */
export function createExpiredRowSweeper(firestore: Firestore, now: () => number): () => void {
  let lastSweepMs = Number.NEGATIVE_INFINITY;
  return () => {
    const nowMs = now();
    if (nowMs - lastSweepMs < SWEEP_INTERVAL_MS) return;
    lastSweepMs = nowMs;
    removeExpiredOauthRows(firestore, nowMs).catch(() => {
      console.error("oauth expired-row sweep failed");
    });
  };
}
