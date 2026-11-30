import {
  OAUTH_CONNECTION_LIMIT,
  type OauthApproveInput,
  type OauthConsentOutcome,
  type OauthConsentRequest,
} from "@vega/shared";
import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { AppError } from "../../core/errors";
import { hashAccessToken } from "../access-tokens/token-codec";
import { assertValidTimeZone } from "../access-tokens/token-store";
import { removeConnectionTokens } from "./cleanup";
import {
  buildRevocation,
  CODE_LIFETIME_MS,
  CODE_RETENTION_MS,
  isPast,
  OAUTH_CODES,
  OAUTH_CONNECTIONS,
  OAUTH_REQUESTS,
  REQUEST_LIFETIME_MS,
  type StoredCode,
  type StoredConnection,
  type StoredRequest,
  toIso,
  toPurgeAt,
} from "./stored-rows";
import { generateAuthorizationCode, generateConnectionId, generateRequestId } from "./token-codec";

/** Anyone can start a request before signing in, so the number waiting at once is capped. */
const PENDING_REQUEST_LIMIT = 200;

export type AuthorizationRequestDraft = Omit<StoredRequest, "createdAt" | "expiresAt" | "purgeAt">;

export class PendingRequestLimitError extends Error {
  constructor() {
    super("too many authorization requests are waiting for an answer");
    this.name = "PendingRequestLimitError";
  }
}

/** Every authorization response names its issuer (RFC 9207), errors included. */
export function buildAuthorizationRedirect(
  redirectUri: string,
  issuer: string,
  parameters: Record<string, string | null>,
): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries({ ...parameters, iss: issuer })) {
    if (value !== null) url.searchParams.set(name, value);
  }
  return url.href;
}

export async function createAuthorizationRequest(
  firestore: Firestore,
  draft: AuthorizationRequestDraft,
  nowMs: number,
): Promise<string> {
  const id = generateRequestId();
  const expiryMs = nowMs + REQUEST_LIFETIME_MS;
  const stored: StoredRequest = {
    ...draft,
    createdAt: toIso(nowMs),
    expiresAt: toIso(expiryMs),
    purgeAt: toPurgeAt(expiryMs),
  };
  const requests = firestore.collection(OAUTH_REQUESTS);
  const admission = requests.doc("admission");
  await firestore.runTransaction(async (transaction) => {
    // Serialize admissions across instances, including when the pending query is empty.
    await transaction.get(admission);
    const pending = await transaction.get(
      requests.orderBy("expiresAt").select("expiresAt").limit(PENDING_REQUEST_LIMIT),
    );
    if (pending.size === PENDING_REQUEST_LIMIT) {
      const oldest = pending.docs[0];
      if (!isPast(oldest.get("expiresAt"), nowMs)) throw new PendingRequestLimitError();
      transaction.delete(oldest.ref);
    }
    transaction.set(admission, { lastAcceptedAt: toPurgeAt(nowMs) });
    transaction.create(requests.doc(id), stored);
  });
  return id;
}

function requireLiveRequest(stored: StoredRequest | undefined, nowMs: number): StoredRequest {
  if (!stored?.expiresAt || isPast(stored.expiresAt, nowMs)) {
    throw new AppError("NOT_FOUND", "authorization request expired or unknown");
  }
  return stored;
}

async function removeIfExpired(
  requestRef: DocumentReference,
  stored: StoredRequest | undefined,
  nowMs: number,
): Promise<void> {
  if (!stored || !isPast(stored.expiresAt, nowMs)) return;
  await requestRef.delete().catch(() => {
    console.error("expired authorization request could not be removed");
  });
}

export async function readConsentRequest(
  firestore: Firestore,
  id: string,
  nowMs: number,
): Promise<OauthConsentRequest> {
  const requestRef = firestore.collection(OAUTH_REQUESTS).doc(id);
  const found = (await requestRef.get()).data() as StoredRequest | undefined;
  await removeIfExpired(requestRef, found, nowMs);
  const stored = requireLiveRequest(found, nowMs);
  return {
    clientName: stored.clientName,
    clientHost: new URL(stored.clientId).host,
    redirectHost: new URL(stored.redirectUri).host,
    requestedScope: stored.requestedScope,
  };
}

/**
 * One transaction ends the request, replaces any earlier connection of the same app, and
 * mints the one-time code, so a double submit can never leave two connections or two codes.
 */
export async function approveAuthorizationRequest(
  firestore: Firestore,
  uid: string,
  input: OauthApproveInput,
  issuer: string,
  nowMs: number,
): Promise<OauthConsentOutcome> {
  assertValidTimeZone(input.timeZone);
  const requestRef = firestore.collection(OAUTH_REQUESTS).doc(input.id);
  const connections = firestore.collection(OAUTH_CONNECTIONS);
  const code = generateAuthorizationCode();
  const connectionId = generateConnectionId();

  const { request, replacedIds } = await firestore.runTransaction(async (transaction) => {
    const stored = requireLiveRequest(
      (await transaction.get(requestRef)).data() as StoredRequest | undefined,
      nowMs,
    );
    const active = await transaction.get(
      connections.where("uid", "==", uid).where("revokedAt", "==", null),
    );
    const replaced = active.docs.filter((doc) => doc.get("clientId") === stored.clientId);
    if (active.size - replaced.length >= OAUTH_CONNECTION_LIMIT) {
      throw new AppError("BAD_REQUEST", "connection limit reached: revoke one first");
    }

    const connection: StoredConnection = {
      id: connectionId,
      uid,
      clientId: stored.clientId,
      clientName: stored.clientName,
      scope: input.scope,
      timeZone: input.timeZone,
      resource: stored.resource,
      createdAt: toIso(nowMs),
      lastUsedAt: null,
      revokedAt: null,
      purgeAt: null,
    };
    const codeExpiryMs = nowMs + CODE_LIFETIME_MS;
    const storedCode: StoredCode = {
      uid,
      connectionId,
      clientId: stored.clientId,
      codeChallenge: stored.codeChallenge,
      redirectUri: stored.redirectUri,
      resource: stored.resource,
      expiresAt: toIso(codeExpiryMs),
      usedAt: null,
      successorSeed: null,
      purgeAt: toPurgeAt(codeExpiryMs + CODE_RETENTION_MS),
    };
    for (const doc of replaced) transaction.update(doc.ref, buildRevocation(nowMs));
    transaction.create(connections.doc(connectionId), connection);
    transaction.create(firestore.collection(OAUTH_CODES).doc(hashAccessToken(code)), storedCode);
    transaction.delete(requestRef);
    return { request: stored, replacedIds: replaced.map((doc) => doc.id) };
  });

  await removeConnectionTokens(firestore, replacedIds).catch(() => {
    console.error("tokens of a replaced connection could not be removed");
  });
  return {
    redirectUrl: buildAuthorizationRedirect(request.redirectUri, issuer, {
      code,
      state: request.state,
    }),
  };
}

export async function denyAuthorizationRequest(
  firestore: Firestore,
  id: string,
  issuer: string,
  nowMs: number,
): Promise<OauthConsentOutcome> {
  const requestRef = firestore.collection(OAUTH_REQUESTS).doc(id);
  const request = await firestore.runTransaction(async (transaction) => {
    const stored = requireLiveRequest(
      (await transaction.get(requestRef)).data() as StoredRequest | undefined,
      nowMs,
    );
    transaction.delete(requestRef);
    return stored;
  });
  return {
    redirectUrl: buildAuthorizationRedirect(request.redirectUri, issuer, {
      error: "access_denied",
      state: request.state,
    }),
  };
}
