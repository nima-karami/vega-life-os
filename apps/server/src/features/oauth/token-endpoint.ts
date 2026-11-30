import { type OauthHttpDeps, readSingleParameter } from "./authorize";
import { exchangeAuthorizationCode, rotateRefreshToken, type TokenResponse } from "./token-grants";

const MAX_FORM_BYTES = 16 * 1024;
const FORM_CONTENT_TYPE = "application/x-www-form-urlencoded";

const CLIENT_CREDENTIAL_PARAMETERS = ["client_secret", "client_assertion", "client_assertion_type"];

type TokenError = "invalid_request" | "invalid_client" | "invalid_grant" | "unsupported_grant_type";

function respondJson(
  status: number,
  body: TokenResponse | { error: TokenError },
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      ...extraHeaders,
    },
  });
}

function respondGrant(response: TokenResponse | null): Response {
  return response === null
    ? respondJson(400, { error: "invalid_grant" })
    : respondJson(200, response);
}

async function readBoundedText(request: Request, maxBytes: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let receivedBytes = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    receivedBytes += value.byteLength;
    if (receivedBytes > maxBytes) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

async function readForm(request: Request): Promise<URLSearchParams | null> {
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.split(";")[0].trim().toLowerCase() !== FORM_CONTENT_TYPE) return null;
  const body = await readBoundedText(request, MAX_FORM_BYTES);
  return body === null ? null : new URLSearchParams(body);
}

function hasInvalidOptionalParameter(form: URLSearchParams, name: string): boolean {
  return form.has(name) && readSingleParameter(form, name) === null;
}

async function grantFromCode(form: URLSearchParams, deps: OauthHttpDeps): Promise<Response> {
  const code = readSingleParameter(form, "code");
  const codeVerifier = readSingleParameter(form, "code_verifier");
  const clientId = readSingleParameter(form, "client_id");
  if (code === null || codeVerifier === null || clientId === null) {
    return respondJson(400, { error: "invalid_request" });
  }
  if (
    hasInvalidOptionalParameter(form, "redirect_uri") ||
    hasInvalidOptionalParameter(form, "resource")
  ) {
    return respondGrant(null);
  }
  return respondGrant(
    await exchangeAuthorizationCode(
      deps.firestore,
      {
        code,
        codeVerifier,
        clientId,
        redirectUri: readSingleParameter(form, "redirect_uri"),
        resource: readSingleParameter(form, "resource"),
      },
      deps.now(),
    ),
  );
}

async function grantFromRefresh(form: URLSearchParams, deps: OauthHttpDeps): Promise<Response> {
  const refreshToken = readSingleParameter(form, "refresh_token");
  if (refreshToken === null) return respondJson(400, { error: "invalid_request" });
  if (
    hasInvalidOptionalParameter(form, "client_id") ||
    hasInvalidOptionalParameter(form, "resource")
  ) {
    return respondGrant(null);
  }
  return respondGrant(
    await rotateRefreshToken(
      deps.firestore,
      {
        refreshToken,
        clientId: readSingleParameter(form, "client_id"),
        resource: readSingleParameter(form, "resource"),
      },
      deps.now(),
    ),
  );
}

/**
 * The metadata advertises `none` only. A request that authenticates any other way is using a
 * method this server never agreed to, and is refused instead of being treated as public.
 */
function refuseClientCredentials(request: Request, form: URLSearchParams): Response | null {
  if (request.headers.has("authorization")) {
    return respondJson(401, { error: "invalid_client" }, { "WWW-Authenticate": "Basic" });
  }
  if (CLIENT_CREDENTIAL_PARAMETERS.some((name) => form.has(name))) {
    return respondJson(400, { error: "invalid_client" });
  }
  return null;
}

export async function handleTokenRequest(request: Request, deps: OauthHttpDeps): Promise<Response> {
  deps.sweepExpiredRows();
  const form = await readForm(request);
  if (form === null) return respondJson(400, { error: "invalid_request" });
  const refusal = refuseClientCredentials(request, form);
  if (refusal !== null) return refusal;
  const grantType = readSingleParameter(form, "grant_type");
  if (grantType === "authorization_code") return grantFromCode(form, deps);
  if (grantType === "refresh_token") return grantFromRefresh(form, deps);
  return respondJson(400, {
    error: grantType === null ? "invalid_request" : "unsupported_grant_type",
  });
}
