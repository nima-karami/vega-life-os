import {
  OAUTH_CONNECTION_LIMIT,
  type OauthApproveInput,
  type OauthConsentOutcome,
  type OauthConsentRequest,
} from "@vega/shared";
import type { Firestore } from "firebase-admin/firestore";
import { AppError } from "../../core/errors";
import { hashAccessToken } from "../access-tokens/token-codec";
import { assertValidTimeZone } from "../access-tokens/token-store";
import {
  CODE_LIFETIME_MS,
  isPast,
  OAUTH_CODES,
  OAUTH_CONNECTIONS,
  OAUTH_REQUESTS,
  REQUEST_LIFETIME_MS,
  type StoredCode,
  type StoredConnection,
  type StoredRequest,
  toIso,
} from "./stored-rows";
import { generateAuthorizationCode, generateConnectionId, generateRequestId } from "./token-codec";

export type AuthorizationRequestDraft = Omit<StoredRequest, "createdAt" | "expiresAt">;

/** Every authorization response names its issuer (RFC 9207), errors included. */
export function buildAuthorizationRedirect(
  redirectUri: string,
  issuer: string,
  parameters: Record<string, string>,
): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries({ ...parameters, iss: issuer })) {
    url.searchParams.set(name, value);
  }
  return url.href;
}

export async function createAuthorizationRequest(
  firestore: Firestore,
  draft: AuthorizationRequestDraft,
  nowMs: number,
): Promise<string> {
  const id = generateRequestId();
  const stored: StoredRequest = {
    ...draft,
    createdAt: toIso(nowMs),
    expiresAt: toIso(nowMs + REQUEST_LIFETIME_MS),
  };
  await firestore.collection(OAUTH_REQUESTS).doc(id).create(stored);
  return id;
}

function requireLiveRequest(stored: StoredRequest | undefined, nowMs: number): StoredRequest {
  if (!stored || isPast(stored.expiresAt, nowMs)) {
    throw new AppError("NOT_FOUND", "authorization request expired or unknown");
  }
  return stored;
}

export async function readConsentRequest(
  firestore: Firestore,
  id: string,
  nowMs: number,
): Promise<OauthConsentRequest> {
  const snapshot = await firestore.collection(OAUTH_REQUESTS).doc(id).get();
  const stored = requireLiveRequest(snapshot.data() as StoredRequest | undefined, nowMs);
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

  const request = await firestore.runTransaction(async (transaction) => {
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
    };
    const storedCode: StoredCode = {
      uid,
      connectionId,
      clientId: stored.clientId,
      codeChallenge: stored.codeChallenge,
      redirectUri: stored.redirectUri,
      resource: stored.resource,
      expiresAt: toIso(nowMs + CODE_LIFETIME_MS),
      usedAt: null,
    };
    for (const doc of replaced) transaction.update(doc.ref, { revokedAt: toIso(nowMs) });
    transaction.create(connections.doc(connectionId), connection);
    transaction.create(firestore.collection(OAUTH_CODES).doc(hashAccessToken(code)), storedCode);
    transaction.delete(requestRef);
    return stored;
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
