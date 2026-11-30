import type { AccessTokenScope } from "@vega/shared";
import type { Firestore } from "firebase-admin/firestore";
import { type AuthorizationServer, isSameResource } from "./authorization-server";
import { ClientMetadataError, type ClientMetadataLoader } from "./client-metadata";
import { isCodeChallenge } from "./pkce";
import { isRegisteredRedirect } from "./redirect-match";
import {
  buildAuthorizationRedirect,
  createAuthorizationRequest,
  PendingRequestLimitError,
} from "./request-store";

const STATE_LENGTH_LIMIT = 1024;

export type OauthHttpDeps = {
  firestore: Firestore;
  server: AuthorizationServer;
  loadClientMetadata: ClientMetadataLoader;
  now: () => number;
  sweepExpiredRows: () => void;
};

type AuthorizeError =
  | "unsupported_response_type"
  | "invalid_request"
  | "invalid_target"
  | "temporarily_unavailable";

/** RFC 6749 §3.1: a parameter sent twice is as invalid as one not sent. */
export function readSingleParameter(parameters: URLSearchParams, name: string): string | null {
  const values = parameters.getAll(name);
  return values.length === 1 && values[0] !== "" ? values[0] : null;
}

function renderErrorPage(reason: string): Response {
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>VEGA</title></head><body><h1>This app can't connect to VEGA</h1><p>${reason}</p></body></html>`;
  return new Response(page, {
    status: 400,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Cache-Control": "no-store",
    },
  });
}

function redirectTo(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}

function readState(parameters: URLSearchParams): string | null {
  const state = readSingleParameter(parameters, "state");
  return state !== null && state.length <= STATE_LENGTH_LIMIT ? state : null;
}

/** `state` is the client's to use or not (RFC 6749 §4.1.1); PKCE is what this server requires. */
function isStateUsable(parameters: URLSearchParams): boolean {
  return !parameters.has("state") || readState(parameters) !== null;
}

/** This server is one resource, so a request that names none can only mean this one. */
function isResourceAcceptable(parameters: URLSearchParams, server: AuthorizationServer): boolean {
  if (!parameters.has("resource")) return true;
  const resource = readSingleParameter(parameters, "resource");
  return resource !== null && isSameResource(resource, server.resource);
}

/** The owner picks the scope on the consent page; the request only says what the app hoped for. */
function readRequestedScope(parameters: URLSearchParams): AccessTokenScope {
  const requested = readSingleParameter(parameters, "scope")?.split(/\s+/) ?? [];
  return requested.includes("write") ? "write" : "read";
}

function findRequestError(
  parameters: URLSearchParams,
  server: AuthorizationServer,
): AuthorizeError | null {
  if (readSingleParameter(parameters, "response_type") !== "code") {
    return "unsupported_response_type";
  }
  const challenge = readSingleParameter(parameters, "code_challenge");
  const isPkceValid =
    readSingleParameter(parameters, "code_challenge_method") === "S256" &&
    challenge !== null &&
    isCodeChallenge(challenge);
  if (!isPkceValid || !isStateUsable(parameters)) return "invalid_request";
  return isResourceAcceptable(parameters, server) ? null : "invalid_target";
}

async function loadTrustedClient(loadClientMetadata: ClientMetadataLoader, clientId: string) {
  try {
    return await loadClientMetadata(clientId);
  } catch (error) {
    if (error instanceof ClientMetadataError) return null;
    throw error;
  }
}

/**
 * A client or redirect that fails validation gets an error page and is never redirected to.
 * Every later failure goes back to the now-trusted redirect with `error`, `state` and `iss`.
 */
export async function handleAuthorizeRequest(
  request: Request,
  deps: OauthHttpDeps,
): Promise<Response> {
  const parameters = new URL(request.url).searchParams;
  const clientId = readSingleParameter(parameters, "client_id");
  const redirectUri = readSingleParameter(parameters, "redirect_uri");
  if (clientId === null || redirectUri === null) {
    return renderErrorPage("The request is missing its client or its return address.");
  }
  const client = await loadTrustedClient(deps.loadClientMetadata, clientId);
  if (client === null) return renderErrorPage("This app isn't allowed to connect.");
  if (!isRegisteredRedirect(redirectUri, client.redirectUris)) {
    return renderErrorPage("The return address doesn't belong to this app.");
  }

  const state = readState(parameters);
  const redirectWithError = (error: AuthorizeError) =>
    redirectTo(buildAuthorizationRedirect(redirectUri, deps.server.issuer, { error, state }));
  const requestError = findRequestError(parameters, deps.server);
  if (requestError !== null) return redirectWithError(requestError);

  const draft = {
    clientId: client.clientId,
    clientName: client.clientName,
    redirectUri,
    codeChallenge: readSingleParameter(parameters, "code_challenge") ?? "",
    resource: deps.server.resource,
    requestedScope: readRequestedScope(parameters),
    state,
  };
  try {
    const requestId = await createAuthorizationRequest(deps.firestore, draft, deps.now());
    const consentUrl = new URL(deps.server.consentUrl);
    consentUrl.searchParams.set("request", requestId);
    return redirectTo(consentUrl.href);
  } catch (error) {
    if (!(error instanceof PendingRequestLimitError)) throw error;
    return redirectWithError("temporarily_unavailable");
  }
}
