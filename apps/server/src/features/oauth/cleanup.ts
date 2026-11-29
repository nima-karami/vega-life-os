import type { Firestore } from "firebase-admin/firestore";
import { OAUTH_CODES, OAUTH_REQUESTS, OAUTH_TOKENS, toIso } from "./stored-rows";

const SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const SWEEP_BATCH_SIZE = 200;
const EXPIRING_COLLECTIONS = [OAUTH_REQUESTS, OAUTH_CODES, OAUTH_TOKENS] as const;

/** A retired refresh token keeps its original expiry, so reuse stays detectable until then. */
export async function removeExpiredOauthRows(firestore: Firestore, nowMs: number): Promise<number> {
  let removedCount = 0;
  for (const collection of EXPIRING_COLLECTIONS) {
    const expired = await firestore
      .collection(collection)
      .where("expiresAt", "<", toIso(nowMs))
      .limit(SWEEP_BATCH_SIZE)
      .get();
    if (expired.empty) continue;
    const batch = firestore.batch();
    for (const doc of expired.docs) batch.delete(doc.ref);
    await batch.commit();
    removedCount += expired.size;
  }
  return removedCount;
}

/** Runs the sweep at most once an hour per instance, off the request path. */
export function createExpiredRowSweeper(firestore: Firestore, now: () => number): () => void {
  let lastSweepMs = 0;
  return () => {
    const nowMs = now();
    if (nowMs - lastSweepMs < SWEEP_INTERVAL_MS) return;
    lastSweepMs = nowMs;
    removeExpiredOauthRows(firestore, nowMs).catch(() => {
      console.error("oauth expired-row sweep failed");
    });
  };
}
