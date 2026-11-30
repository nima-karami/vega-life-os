import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { OAUTH_CONNECTION_LIMIT } from "@vega/shared";
import { type DocumentReference, Timestamp } from "firebase-admin/firestore";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { bootTestServer, type TestServer } from "../../../test/harness";
import { hashAccessToken } from "../../access-tokens/token-codec";
import { createAccessToken, revokeAccessToken } from "../../access-tokens/token-store";
import { removeExpiredOauthRows } from "../cleanup";
import type { TokenResponse } from "../token-grants";
import {
  CHATGPT_CLIENT,
  CHATGPT_REDIRECT,
  CLAUDE_CLIENT,
  CLAUDE_CODE_CLIENT,
  CLAUDE_REDIRECT,
  publishedClientDocuments,
} from "./published-client-documents";

const ISSUER = "https://api.vega.example";
const RESOURCE = `${ISSUER}/mcp`;
const CONSENT_PAGE = "https://app.vega.example/connect";
const WRITE_TOOL = "create_record";
const READ_TOOLS = ["describe_collection", "get_day", "get_overview", "get_record", "list_records"];
const PENDING_REQUEST_LIMIT = 200;

type AuthorizeParameters = Record<string, string | undefined>;
type Scope = "read" | "write";
type Connected = { tokens: TokenResponse; verifier: string; code: string; uid: string };

let server: TestServer;
let callerCount = 0;

/** Each call arrives from its own address, so the per-address limits never couple two tests. */
function nextCallerAddress(): string {
  callerCount += 1;
  return `198.51.${Math.floor(callerCount / 250)}.${(callerCount % 250) + 1}`;
}

function createPkcePair() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

function authorize(overrides: AuthorizeParameters = {}, baseUrl = server.url) {
  const parameters: AuthorizeParameters = {
    response_type: "code",
    client_id: CLAUDE_CLIENT,
    redirect_uri: CLAUDE_REDIRECT,
    code_challenge: createPkcePair().challenge,
    code_challenge_method: "S256",
    resource: RESOURCE,
    state: "state-123",
    ...overrides,
  };
  const url = new URL("/oauth/authorize", baseUrl);
  for (const [name, value] of Object.entries(parameters)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return fetch(url, { redirect: "manual", headers: { "X-Forwarded-For": nextCallerAddress() } });
}

async function startConsent(overrides: AuthorizeParameters = {}): Promise<string> {
  const response = await authorize(overrides);
  expect(response.status).toBe(302);
  const location = new URL(response.headers.get("location") ?? "");
  expect(`${location.origin}${location.pathname}`).toBe(CONSENT_PAGE);
  const requestId = location.searchParams.get("request");
  if (!requestId) throw new Error("the consent redirect carries no request id");
  return requestId;
}

function requestToken(form: Record<string, string>, callerAddress = nextCallerAddress()) {
  return fetch(`${server.url}/oauth/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "X-Forwarded-For": callerAddress,
    },
    body: new URLSearchParams(form),
  });
}

async function approveToCode(uid: string, scope: Scope, overrides: AuthorizeParameters = {}) {
  const { verifier, challenge } = createPkcePair();
  const requestId = await startConsent({ code_challenge: challenge, ...overrides });
  const { redirectUrl } = await server
    .asUid(uid)
    .oauth.approve.mutate({ id: requestId, scope, timeZone: "America/Toronto" });
  const code = new URL(redirectUrl).searchParams.get("code");
  if (!code) throw new Error("the approval redirect carries no code");
  return { code, verifier, redirectUrl };
}

function codeForm(code: string, verifier: string): Record<string, string> {
  return {
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    client_id: CLAUDE_CLIENT,
    redirect_uri: CLAUDE_REDIRECT,
    resource: RESOURCE,
  };
}

function refreshForm(refreshToken: string): Record<string, string> {
  return {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: CLAUDE_CLIENT,
    resource: RESOURCE,
  };
}

async function connectApp(scope: Scope, uid: string = randomUUID()): Promise<Connected> {
  const { code, verifier } = await approveToCode(uid, scope);
  const response = await requestToken(codeForm(code, verifier));
  expect(response.status).toBe(200);
  return { tokens: (await response.json()) as TokenResponse, verifier, code, uid };
}

function postMcp(token?: string, extraHeaders: Record<string, string> = {}, baseUrl = server.url) {
  return fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...extraHeaders,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
}

async function listToolNames(token: string): Promise<string[]> {
  const client = new Client({ name: "oauth-test", version: "1" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL("/mcp", server.url), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  try {
    return (await client.listTools()).tools.map(({ name }) => name).sort();
  } finally {
    await client.close();
  }
}

async function expectInvalidGrant(response: Response) {
  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "invalid_grant" });
}

async function countTokensOfUser(uid: string): Promise<number> {
  const connections = await server.firestore
    .collection("oauthConnections")
    .where("uid", "==", uid)
    .get();
  let tokenCount = 0;
  for (const connection of connections.docs) {
    const tokens = await server.firestore
      .collection("oauthTokens")
      .where("connectionId", "==", connection.id)
      .get();
    tokenCount += tokens.size;
  }
  return tokenCount;
}

async function countRequestsWithState(state: string): Promise<number> {
  const requests = await server.firestore
    .collection("oauthRequests")
    .where("state", "==", state)
    .get();
  return requests.size;
}

const exists = async (ref: DocumentReference) => (await ref.get()).exists;
const toPast = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
const purgeable = () => Timestamp.fromMillis(Date.now() - 1000);

const fetchPublishedDocument = async (url: URL) => {
  if (!(url.href in publishedClientDocuments)) throw new Error("unreachable");
  return publishedClientDocuments[url.href];
};

beforeAll(async () => {
  server = await bootTestServer({ fetchClientDocument: fetchPublishedDocument });
});

afterAll(async () => {
  await server?.close();
});

describe("discovery", () => {
  it("AC1: challenges an unauthenticated MCP call with the resource metadata pointer", async () => {
    const response = await postMcp();

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${ISSUER}/.well-known/oauth-protected-resource/mcp", scope="read"`,
    );
  });

  it("AC2: serves both metadata documents with one issuer and the exact MCP resource", async () => {
    const [atRoot, atMcpPath, authorizationServer] = await Promise.all(
      [
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-protected-resource/mcp",
        "/.well-known/oauth-authorization-server",
      ].map(async (path) => (await fetch(`${server.url}${path}`)).json()),
    );

    expect(atRoot).toEqual({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      scopes_supported: ["read", "write"],
      bearer_methods_supported: ["header"],
    });
    expect(atMcpPath).toEqual(atRoot);
    expect(authorizationServer).toEqual({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/oauth/authorize`,
      token_endpoint: `${ISSUER}/oauth/token`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      scopes_supported: ["read", "write"],
    });
  });

  it("takes the issuer from configuration, whatever Host the request names", async () => {
    const response = await fetch(`${server.url}/.well-known/oauth-authorization-server`, {
      headers: { "X-Forwarded-Host": "evil.test", Forwarded: "host=evil.test" },
    });
    expect(new URL(server.url).host).not.toBe(new URL(ISSUER).host);
    expect(JSON.stringify(await response.json())).not.toContain("evil.test");
  });
});

describe("authorization code flow", () => {
  it("AC3: claude.ai, by the document it publishes, gets a token that lists the tools", async () => {
    const uid = randomUUID();
    const { verifier, challenge } = createPkcePair();
    const requestId = await startConsent({ code_challenge: challenge, scope: "read write" });

    await expect(server.asUid(uid).oauth.getRequest.query({ id: requestId })).resolves.toEqual({
      clientName: "Claude",
      clientHost: "claude.ai",
      redirectHost: "claude.ai",
      requestedScope: "write",
    });

    const { redirectUrl } = await server
      .asUid(uid)
      .oauth.approve.mutate({ id: requestId, scope: "read", timeZone: "America/Toronto" });
    const redirect = new URL(redirectUrl);
    expect(`${redirect.origin}${redirect.pathname}`).toBe(CLAUDE_REDIRECT);
    expect(redirect.searchParams.get("state")).toBe("state-123");
    expect(redirect.searchParams.get("iss")).toBe(ISSUER);

    const response = await requestToken(
      codeForm(redirect.searchParams.get("code") ?? "", verifier),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const tokens = (await response.json()) as TokenResponse;
    expect(tokens).toEqual({
      access_token: expect.stringMatching(/^vega_oat_/),
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: expect.stringMatching(/^vega_ort_/),
      scope: "read",
    });

    await expect(listToolNames(tokens.access_token)).resolves.toEqual(READ_TOOLS);
    const connections = await server.asUid(uid).oauth.listConnections.query();
    expect(connections).toMatchObject([
      {
        id: expect.stringMatching(/^oac_/),
        clientName: "Claude",
        clientHost: "claude.ai",
        scope: "read",
      },
    ]);
    expect(Object.keys(connections[0]).sort()).toEqual([
      "clientHost",
      "clientName",
      "createdAt",
      "id",
      "lastUsedAt",
      "scope",
    ]);
  });

  it("stores only hashes of the code and the tokens", async () => {
    const { tokens, code, uid } = await connectApp("read");

    for (const secret of [code, tokens.access_token, tokens.refresh_token]) {
      const collection = secret === code ? "oauthCodes" : "oauthTokens";
      const stored = await server.firestore
        .collection(collection)
        .doc(hashAccessToken(secret))
        .get();
      expect(stored.exists).toBe(true);
      expect(JSON.stringify(stored.data())).not.toContain(secret);
    }
    expect(await countTokensOfUser(uid)).toBe(2);
  });

  it("lets Claude Code return to a loopback port it picked itself", async () => {
    const uid = randomUUID();
    const { code, verifier, redirectUrl } = await approveToCode(uid, "read", {
      client_id: CLAUDE_CODE_CLIENT,
      redirect_uri: "http://localhost:53124/callback",
    });
    expect(redirectUrl.startsWith("http://localhost:53124/callback?")).toBe(true);

    const response = await requestToken({
      ...codeForm(code, verifier),
      client_id: CLAUDE_CODE_CLIENT,
      redirect_uri: "http://localhost:53124/callback",
    });
    expect(response.status).toBe(200);
  });

  it("names the issuer on every ChatGPT response, a denial included", async () => {
    const uid = randomUUID();
    const chatgpt = { client_id: CHATGPT_CLIENT, redirect_uri: CHATGPT_REDIRECT };
    const approved = await approveToCode(uid, "write", chatgpt);
    expect(new URL(approved.redirectUrl).searchParams.get("iss")).toBe(ISSUER);
    const exchanged = await requestToken({
      ...codeForm(approved.code, approved.verifier),
      ...chatgpt,
    });
    expect(exchanged.status).toBe(200);
    const { access_token: accessToken } = (await exchanged.json()) as TokenResponse;
    expect(await listToolNames(accessToken)).toEqual(
      expect.arrayContaining([...READ_TOOLS, WRITE_TOOL]),
    );

    const requestId = await startConsent(chatgpt);
    const denied = new URL(
      (await server.asUid(uid).oauth.deny.mutate({ id: requestId })).redirectUrl,
    );
    expect(`${denied.origin}${denied.pathname}`).toBe(CHATGPT_REDIRECT);
    expect(Object.fromEntries(denied.searchParams)).toEqual({
      error: "access_denied",
      state: "state-123",
      iss: ISSUER,
    });
    await expect(
      server.asUid(uid).oauth.approve.mutate({ id: requestId, scope: "read", timeZone: "UTC" }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });
});

describe("AC4: a code that does not match its request issues nothing", () => {
  it.each<[string, Record<string, string>]>([
    ["a wrong verifier", { code_verifier: createPkcePair().verifier }],
    ["a mismatched redirect_uri", { redirect_uri: "https://claude.ai/api/mcp/other" }],
    ["a mismatched resource", { resource: "https://other.example/mcp" }],
    ["another client", { client_id: CHATGPT_CLIENT }],
  ])("%s fails with invalid_grant and leaves the code usable", async (_case, change) => {
    const uid = randomUUID();
    const { code, verifier } = await approveToCode(uid, "read");

    await expectInvalidGrant(await requestToken({ ...codeForm(code, verifier), ...change }));
    expect(await countTokensOfUser(uid)).toBe(0);
    expect((await requestToken(codeForm(code, verifier))).status).toBe(200);
  });

  it("an expired code fails with invalid_grant", async () => {
    const uid = randomUUID();
    const { code, verifier } = await approveToCode(uid, "read");
    await server.firestore
      .collection("oauthCodes")
      .doc(hashAccessToken(code))
      .update({ expiresAt: new Date(Date.now() - 1000).toISOString() });

    await expectInvalidGrant(await requestToken(codeForm(code, verifier)));
    expect(await countTokensOfUser(uid)).toBe(0);
  });

  async function useBeyondGrace(code: string) {
    await server.firestore
      .collection("oauthCodes")
      .doc(hashAccessToken(code))
      .update({ usedAt: toPast(11_000) });
  }

  it("a retry inside the grace window gets the pair it was already given", async () => {
    const { tokens, code, verifier, uid } = await connectApp("read");

    const retry = await requestToken(codeForm(code, verifier));
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
    });
    expect(await countTokensOfUser(uid)).toBe(2);
    expect((await postMcp(tokens.access_token)).status).toBe(200);
  });

  it("a used code that returns after the grace window takes its connection down", async () => {
    const { tokens, code, verifier } = await connectApp("read");
    await useBeyondGrace(code);

    await expectInvalidGrant(await requestToken(codeForm(code, verifier)));
    expect((await postMcp(tokens.access_token)).status).toBe(401);
    await expectInvalidGrant(await requestToken(refreshForm(tokens.refresh_token)));
  });

  it.each<[string, Record<string, string>]>([
    ["a wrong verifier", { code_verifier: createPkcePair().verifier }],
    ["another client", { client_id: CHATGPT_CLIENT }],
    ["a mismatched redirect_uri", { redirect_uri: "https://claude.ai/api/mcp/other" }],
    ["a mismatched resource", { resource: "https://other.example/mcp" }],
    ["an empty resource", { resource: "" }],
  ])("a used code replayed with %s is refused and the connection lives on", async (_case, change) => {
    const { tokens, code, verifier } = await connectApp("read");
    const replay = { ...codeForm(code, verifier), ...change };

    await expectInvalidGrant(await requestToken(replay));
    await useBeyondGrace(code);
    await expectInvalidGrant(await requestToken(replay));
    expect((await postMcp(tokens.access_token)).status).toBe(200);
  });

  it("two exchanges racing for one code get one pair, and it works", async () => {
    const uid = randomUUID();
    const { code, verifier } = await approveToCode(uid, "read");

    const responses = await Promise.all([1, 2].map(() => requestToken(codeForm(code, verifier))));
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    const [first, second] = (await Promise.all(
      responses.map((response) => response.json()),
    )) as TokenResponse[];
    expect(second.access_token).toBe(first.access_token);
    expect(second.refresh_token).toBe(first.refresh_token);
    expect(await countTokensOfUser(uid)).toBe(2);
    expect((await postMcp(first.access_token)).status).toBe(200);
    expect((await requestToken(refreshForm(first.refresh_token))).status).toBe(200);
  });

  it.each<[string, Record<string, string>, Record<string, string>, number]>([
    ["a signed client assertion", { client_assertion: "eyJ.e30.sig" }, {}, 400],
    ["a client secret", { client_secret: "secret" }, {}, 400],
    ["HTTP Basic credentials", {}, { Authorization: "Basic Y2xpZW50OnNlY3JldA==" }, 401],
  ])("refuses %s: the only method on offer is none", async (_case, extraForm, headers, status) => {
    const uid = randomUUID();
    const { code, verifier } = await approveToCode(uid, "read");

    const response = await fetch(`${server.url}/oauth/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "X-Forwarded-For": nextCallerAddress(),
        ...headers,
      },
      body: new URLSearchParams({ ...codeForm(code, verifier), ...extraForm }),
    });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: "invalid_client" });
    expect(await countTokensOfUser(uid)).toBe(0);
    expect((await requestToken(codeForm(code, verifier))).status).toBe(200);
  });

  it.each<[string, Record<string, string>, string]>([
    ["an unknown grant type", { grant_type: "client_credentials" }, "unsupported_grant_type"],
    ["a missing verifier", { code_verifier: "" }, "invalid_request"],
    ["a missing client_id", { client_id: "" }, "invalid_request"],
  ])("%s is refused before any lookup", async (_case, change, error) => {
    const response = await requestToken({
      ...codeForm("vega_oac_unknown", "v".repeat(43)),
      ...change,
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error });
  });

  it("refuses a JSON body: the token endpoint is form-encoded only", async () => {
    const response = await fetch(`${server.url}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": nextCallerAddress() },
      body: JSON.stringify(codeForm("vega_oac_unknown", "v".repeat(43))),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });
});

describe("AC5: refresh token rotation", () => {
  async function retireBeyondGrace(refreshToken: string) {
    await server.firestore
      .collection("oauthTokens")
      .doc(hashAccessToken(refreshToken))
      .update({ rotatedAt: toPast(11_000) });
  }

  it("rotates the pair, and a retired token outside the grace window revokes the connection", async () => {
    const { tokens, uid } = await connectApp("write");

    const refreshed = await requestToken(refreshForm(tokens.refresh_token));
    expect(refreshed.status).toBe(200);
    expect(refreshed.headers.get("cache-control")).toBe("no-store");
    const rotated = (await refreshed.json()) as TokenResponse;
    expect(rotated.refresh_token).not.toBe(tokens.refresh_token);
    expect(rotated.access_token).not.toBe(tokens.access_token);
    expect(rotated.scope).toBe("read write");
    expect((await postMcp(rotated.access_token)).status).toBe(200);

    await retireBeyondGrace(tokens.refresh_token);
    await expectInvalidGrant(await requestToken(refreshForm(tokens.refresh_token)));

    expect((await postMcp(rotated.access_token)).status).toBe(401);
    await expectInvalidGrant(await requestToken(refreshForm(rotated.refresh_token)));
    await expect(server.asUid(uid).oauth.listConnections.query()).resolves.toEqual([]);
  });

  it("returns the same successor to a retry inside the grace window", async () => {
    const { tokens } = await connectApp("read");

    const first = (await (
      await requestToken(refreshForm(tokens.refresh_token))
    ).json()) as TokenResponse;
    const retry = (await (
      await requestToken(refreshForm(tokens.refresh_token))
    ).json()) as TokenResponse;

    expect(retry.access_token).toBe(first.access_token);
    expect(retry.refresh_token).toBe(first.refresh_token);
    expect((await postMcp(first.access_token)).status).toBe(200);
    expect((await requestToken(refreshForm(first.refresh_token))).status).toBe(200);
  });

  it("gives two racing refreshes the same successor", async () => {
    const { tokens, uid } = await connectApp("read");

    const responses = await Promise.all(
      [1, 2].map(async () => {
        const response = await requestToken(refreshForm(tokens.refresh_token));
        return { status: response.status, body: (await response.json()) as TokenResponse };
      }),
    );

    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    expect(responses[0].body.refresh_token).toBe(responses[1].body.refresh_token);
    expect(await countTokensOfUser(uid)).toBe(4);
  });

  it("slides the refresh lifetime to 90 days from the latest use", async () => {
    const { tokens } = await connectApp("read");
    const rotated = (await (
      await requestToken(refreshForm(tokens.refresh_token))
    ).json()) as TokenResponse;

    const stored = await server.firestore
      .collection("oauthTokens")
      .doc(hashAccessToken(rotated.refresh_token))
      .get();
    const lifetimeDays = (Date.parse(stored.get("expiresAt")) - Date.now()) / 86_400_000;
    expect(lifetimeDays).toBeGreaterThan(89.9);
    expect(lifetimeDays).toBeLessThanOrEqual(90);
  });

  it.each<[string, (tokens: TokenResponse) => Record<string, string>]>([
    ["an unknown refresh token", () => refreshForm("vega_ort_unknown")],
    ["an access token in its place", (tokens) => refreshForm(tokens.access_token)],
    [
      "another client",
      (tokens) => ({ ...refreshForm(tokens.refresh_token), client_id: CHATGPT_CLIENT }),
    ],
    [
      "another resource",
      (tokens) => ({ ...refreshForm(tokens.refresh_token), resource: "https://other.example/mcp" }),
    ],
  ])("%s is invalid_grant and leaves the connection alive", async (_case, buildForm) => {
    const { tokens } = await connectApp("read");

    await expectInvalidGrant(await requestToken(buildForm(tokens)));
    expect((await requestToken(refreshForm(tokens.refresh_token))).status).toBe(200);
  });

  it("an expired refresh token is invalid_grant", async () => {
    const { tokens } = await connectApp("read");
    await server.firestore
      .collection("oauthTokens")
      .doc(hashAccessToken(tokens.refresh_token))
      .update({ expiresAt: new Date(Date.now() - 1000).toISOString() });

    await expectInvalidGrant(await requestToken(refreshForm(tokens.refresh_token)));
  });
});

describe("access tokens at /mcp", () => {
  it("AC6: a read connection cannot call a write tool; a read-and-write connection can", async () => {
    const [reader, writer] = await Promise.all([connectApp("read"), connectApp("write")]);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const connect = async (token: string) => {
      const client = new Client({ name: "scope-test", version: "1" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL("/mcp", server.url), {
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      );
      return client;
    };
    const readClient = await connect(reader.tokens.access_token);
    const writeClient = await connect(writer.tokens.access_token);

    const createValue = {
      name: WRITE_TOOL,
      arguments: { collection: "values", id: "v_oauth", record: { name: "Body" } },
    };
    const readValue = async (uid: string) =>
      (await server.firestore.doc(`users/${uid}/values/v_oauth`).get()).data();

    try {
      expect((await readClient.listTools()).tools.map(({ name }) => name)).not.toContain(
        WRITE_TOOL,
      );
      await expect(readClient.callTool(createValue)).resolves.toMatchObject({ isError: true });
      expect(await readValue(reader.uid)).toBeUndefined();

      expect((await writeClient.listTools()).tools.map(({ name }) => name)).toContain(WRITE_TOOL);
      const created = await writeClient.callTool(createValue);
      expect(created.isError ?? false).toBe(false);
      expect(await readValue(writer.uid)).toMatchObject({ id: "v_oauth", name: "Body" });

      await writeClient.callTool({ name: "get_overview" });
      const [connection] = await server.asUid(writer.uid).oauth.listConnections.query();
      expect(log).toHaveBeenCalledWith({
        uid: writer.uid,
        tokenId: connection.id,
        tool: "get_overview",
      });
      const logged = JSON.stringify(log.mock.calls);
      expect(logged).not.toContain(writer.tokens.access_token);
      expect(logged).not.toContain(reader.tokens.access_token);
    } finally {
      await Promise.all([readClient.close(), writeClient.close()]);
      log.mockRestore();
    }
  });

  it("AC8: revoking a connection in Settings fails its access token on the next call", async () => {
    const { tokens, uid } = await connectApp("write");
    expect((await postMcp(tokens.access_token)).status).toBe(200);
    const [connection] = await server.asUid(uid).oauth.listConnections.query();

    await expect(
      server.asUid(randomUUID()).oauth.revokeConnection.mutate({ id: connection.id }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
    expect((await postMcp(tokens.access_token)).status).toBe(200);

    await expect(
      server.asUid(uid).oauth.revokeConnection.mutate({ id: connection.id }),
    ).resolves.toEqual({ ok: true });

    const afterRevoke = await postMcp(tokens.access_token);
    expect(afterRevoke.status).toBe(401);
    expect(afterRevoke.headers.get("www-authenticate")).toContain("resource_metadata=");
    await expectInvalidGrant(await requestToken(refreshForm(tokens.refresh_token)));
    await expect(server.asUid(uid).oauth.listConnections.query()).resolves.toEqual([]);
    expect(await countTokensOfUser(uid)).toBe(0);
    await expect(
      server.asUid(uid).oauth.revokeConnection.mutate({ id: connection.id }),
    ).rejects.toMatchObject({ data: { code: "NOT_FOUND" } });
  });

  it("AC9: a personal access token works exactly as before, beside OAuth", async () => {
    const uid = randomUUID();
    const nowIso = new Date().toISOString();
    const input = { name: "Claude Code", timeZone: "America/Toronto" };
    const reader = await createAccessToken(
      server.firestore,
      uid,
      { ...input, scope: "read" },
      nowIso,
    );
    const writer = await createAccessToken(
      server.firestore,
      uid,
      { ...input, scope: "write" },
      nowIso,
    );

    await expect(listToolNames(reader.token)).resolves.toEqual(READ_TOOLS);
    expect(await listToolNames(writer.token)).toEqual(
      expect.arrayContaining([...READ_TOOLS, WRITE_TOOL]),
    );
    await expect(server.asUid(uid).oauth.listConnections.query()).resolves.toEqual([]);

    await revokeAccessToken(server.firestore, uid, reader.row.id, nowIso);
    expect((await postMcp(reader.token)).status).toBe(401);
    expect((await postMcp(writer.token)).status).toBe(200);
  });

  it("refuses a refresh token, an expired access token and an unknown bearer", async () => {
    const { tokens } = await connectApp("read");
    expect((await postMcp(tokens.refresh_token)).status).toBe(401);
    expect((await postMcp("vega_oat_unknown")).status).toBe(401);
    expect((await postMcp("eyJhbGciOiJSUzI1NiJ9.e30.signature")).status).toBe(401);

    await server.firestore
      .collection("oauthTokens")
      .doc(hashAccessToken(tokens.access_token))
      .update({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    expect((await postMcp(tokens.access_token)).status).toBe(401);
  });

  it("refuses a token that was minted for another resource", async () => {
    const { tokens, uid } = await connectApp("read");
    const [connection] = await server.asUid(uid).oauth.listConnections.query();
    await server.firestore
      .collection("oauthConnections")
      .doc(connection.id)
      .update({ resource: "https://other.example/mcp" });

    expect((await postMcp(tokens.access_token)).status).toBe(401);
  });
});

describe("AC7: a client that fails validation never reaches consent", () => {
  async function expectErrorPage(response: Response, state: string) {
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(await response.text()).not.toContain("evil.test");
    expect(await countRequestsWithState(state)).toBe(0);
  }

  it.each<[string, AuthorizeParameters]>([
    ["a client_id off the allowlist", { client_id: "https://evil.test/client.json" }],
    ["another document on an allowed host", { client_id: "https://claude.ai/oauth/other" }],
    ["an allowed client_id with a query string", { client_id: `${CLAUDE_CLIENT}?v=2` }],
    ["a redirect_uri the client never registered", { redirect_uri: "https://evil.test/callback" }],
    [
      "a look-alike redirect host",
      { redirect_uri: "https://claude.ai.evil.test/api/mcp/auth_callback" },
    ],
    ["a missing redirect_uri", { redirect_uri: undefined }],
  ])("%s gets an error page, no redirect and no stored request", async (_case, change) => {
    const state = `rejected-${randomUUID()}`;
    await expectErrorPage(await authorize({ ...change, state }), state);
  });

  it("a client whose document is mislabelled or unreachable gets the same error page", async () => {
    const faulty = await bootTestServer({
      fetchClientDocument: async (url) => {
        if (url.href === CHATGPT_CLIENT) throw new Error("unreachable");
        return {
          ...Object(publishedClientDocuments[CLAUDE_CLIENT]),
          client_id: CLAUDE_CODE_CLIENT,
        };
      },
    });
    try {
      for (const clientId of [CLAUDE_CLIENT, CHATGPT_CLIENT]) {
        const state = `faulty-${randomUUID()}`;
        await expectErrorPage(await authorize({ client_id: clientId, state }, faulty.url), state);
      }
    } finally {
      await faulty.close();
    }
  });

  it.each<[string, AuthorizeParameters, string]>([
    ["a response type other than code", { response_type: "token" }, "unsupported_response_type"],
    ["no code challenge", { code_challenge: undefined }, "invalid_request"],
    ["the plain challenge method", { code_challenge_method: "plain" }, "invalid_request"],
    ["a state too long to carry", { state: "s".repeat(2049) }, "invalid_request"],
    ["another server's resource", { resource: "https://other.example/mcp" }, "invalid_target"],
  ])("a trusted client sending %s is sent back with the error and the issuer", async (_case, change, error) => {
    const state = `failed-${randomUUID()}`;
    const response = await authorize({ state, ...change });

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location") ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(CLAUDE_REDIRECT);
    expect(location.searchParams.get("error")).toBe(error);
    expect(location.searchParams.get("iss")).toBe(ISSUER);
    expect(location.searchParams.get("state")).toBe("state" in change ? null : state);
    expect(await countRequestsWithState(state)).toBe(0);
  });
});

describe("parameters a client may leave out", () => {
  it("answers a request that sent no state without one", async () => {
    const uid = randomUUID();
    const approved = await approveToCode(uid, "read", { state: undefined });
    expect(Object.fromEntries(new URL(approved.redirectUrl).searchParams)).toEqual({
      code: approved.code,
      iss: ISSUER,
    });

    const requestId = await startConsent({ state: undefined });
    const { redirectUrl } = await server.asUid(uid).oauth.deny.mutate({ id: requestId });
    expect(Object.fromEntries(new URL(redirectUrl).searchParams)).toEqual({
      error: "access_denied",
      iss: ISSUER,
    });
  });

  it("binds a request that names no resource to this server, the only one there is", async () => {
    const { code, verifier } = await approveToCode(randomUUID(), "read", { resource: undefined });
    const { resource: _omitted, ...bareForm } = codeForm(code, verifier);

    const response = await requestToken(bareForm);
    expect(response.status).toBe(200);
    const { access_token: accessToken } = (await response.json()) as TokenResponse;
    expect((await postMcp(accessToken)).status).toBe(200);
  });
});

describe("consent", () => {
  it("is closed to an anonymous caller", async () => {
    const requestId = await startConsent();
    await expect(server.call.oauth.getRequest.query({ id: requestId })).rejects.toMatchObject({
      data: { code: "UNAUTHORIZED" },
    });
    await expect(
      server.call.oauth.approve.mutate({ id: requestId, scope: "write", timeZone: "UTC" }),
    ).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    await expect(server.call.oauth.listConnections.query()).rejects.toMatchObject({
      data: { code: "UNAUTHORIZED" },
    });
  });

  it("answers NOT_FOUND for an unknown or expired request, and approves a request only once", async () => {
    const owner = server.asUid(randomUUID());
    const approval = { scope: "read" as const, timeZone: "America/Toronto" };
    await expect(owner.oauth.getRequest.query({ id: "unknown" })).rejects.toMatchObject({
      data: { code: "NOT_FOUND" },
    });

    const expiredId = await startConsent();
    await server.firestore
      .collection("oauthRequests")
      .doc(expiredId)
      .update({ expiresAt: toPast(1000) });
    await expect(owner.oauth.approve.mutate({ id: expiredId, ...approval })).rejects.toMatchObject({
      data: { code: "NOT_FOUND" },
    });
    await expect(owner.oauth.getRequest.query({ id: expiredId })).rejects.toMatchObject({
      data: { code: "NOT_FOUND" },
    });
    const expiredRef = server.firestore.collection("oauthRequests").doc(expiredId);
    await vi.waitFor(async () => expect(await exists(expiredRef)).toBe(false));

    const requestId = await startConsent();
    await owner.oauth.approve.mutate({ id: requestId, ...approval });
    await expect(owner.oauth.approve.mutate({ id: requestId, ...approval })).rejects.toMatchObject({
      data: { code: "NOT_FOUND" },
    });
  });

  it("rejects an invalid time zone and leaves the request open", async () => {
    const owner = server.asUid(randomUUID());
    const requestId = await startConsent();
    await expect(
      owner.oauth.approve.mutate({ id: requestId, scope: "read", timeZone: "Mars/Olympus" }),
    ).rejects.toMatchObject({ data: { code: "BAD_REQUEST" } });
    await expect(owner.oauth.getRequest.query({ id: requestId })).resolves.toMatchObject({
      clientHost: "claude.ai",
    });
  });

  it("replaces the earlier connection when the same app connects again", async () => {
    const first = await connectApp("read");
    const second = await connectApp("write", first.uid);

    expect((await postMcp(first.tokens.access_token)).status).toBe(401);
    await expectInvalidGrant(await requestToken(refreshForm(first.tokens.refresh_token)));
    expect((await postMcp(second.tokens.access_token)).status).toBe(200);
    await expect(server.asUid(first.uid).oauth.listConnections.query()).resolves.toMatchObject([
      { clientName: "Claude", scope: "write" },
    ]);
  });

  it("caps a user at ten active connections", async () => {
    const uid = randomUUID();
    const nowIso = new Date().toISOString();
    const batch = server.firestore.batch();
    for (let index = 0; index < OAUTH_CONNECTION_LIMIT; index += 1) {
      batch.set(server.firestore.collection("oauthConnections").doc(`oac_cap_${uid}_${index}`), {
        id: `oac_cap_${uid}_${index}`,
        uid,
        clientId: `https://chatgpt.com/oauth/client-${index}.json`,
        clientName: `App ${index}`,
        scope: "read",
        timeZone: "UTC",
        resource: RESOURCE,
        createdAt: nowIso,
        lastUsedAt: null,
        revokedAt: null,
        purgeAt: null,
      });
    }
    await batch.commit();

    const requestId = await startConsent();
    await expect(
      server.asUid(uid).oauth.approve.mutate({ id: requestId, scope: "read", timeZone: "UTC" }),
    ).rejects.toMatchObject({
      data: { code: "BAD_REQUEST" },
      message: expect.stringContaining("connection limit"),
    });
    await expect(server.asUid(uid).oauth.listConnections.query()).resolves.toHaveLength(
      OAUTH_CONNECTION_LIMIT,
    );
  });
});

describe("housekeeping", () => {
  it("limits token requests per caller address", async () => {
    const callerAddress = "203.0.113.77";
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 61; attempt += 1) {
      const response = await requestToken(refreshForm("vega_ort_unknown"), callerAddress);
      statuses.push(response.status);
    }

    expect(statuses.slice(0, 60).every((status) => status === 400)).toBe(true);
    expect(statuses[60]).toBe(429);
    expect((await requestToken(refreshForm("vega_ort_unknown"))).status).toBe(400);
  });

  async function seedPurgeableRequest(): Promise<DocumentReference> {
    const requestRef = server.firestore.collection("oauthRequests").doc(await startConsent());
    await requestRef.update({ expiresAt: toPast(1000), purgeAt: purgeable() });
    return requestRef;
  }

  it("removes rows past their purge time and keeps live ones", async () => {
    const old = await connectApp("read");
    const current = await connectApp("read");
    const liveRequestId = await startConsent();
    const expiredRequestRef = await seedPurgeableRequest();
    const tokens = server.firestore.collection("oauthTokens");
    const codeRef = server.firestore.collection("oauthCodes").doc(hashAccessToken(old.code));
    const accessRef = tokens.doc(hashAccessToken(old.tokens.access_token));
    const refreshRef = tokens.doc(hashAccessToken(old.tokens.refresh_token));
    const connectionOf = async (uid: string) => {
      const [connection] = await server.asUid(uid).oauth.listConnections.query();
      return server.firestore.collection("oauthConnections").doc(connection.id);
    };
    const oldConnectionRef = await connectionOf(old.uid);
    const currentConnectionRef = await connectionOf(current.uid);
    await Promise.all([
      codeRef.update({ expiresAt: toPast(3_601_000), purgeAt: purgeable() }),
      accessRef.update({ expiresAt: toPast(1000), purgeAt: purgeable() }),
      oldConnectionRef.update({
        revokedAt: toPast(31 * 24 * 60 * 60 * 1000),
        purgeAt: purgeable(),
      }),
    ]);

    expect(await removeExpiredOauthRows(server.firestore, Date.now())).toBeGreaterThanOrEqual(4);

    for (const removed of [codeRef, accessRef, expiredRequestRef, oldConnectionRef]) {
      expect(await exists(removed)).toBe(false);
    }
    const requests = server.firestore.collection("oauthRequests");
    for (const kept of [refreshRef, currentConnectionRef, requests.doc(liveRequestId)]) {
      expect(await exists(kept)).toBe(true);
    }
  });

  it("keeps a revoked connection for 30 days, then lets the sweep take it", async () => {
    const { uid } = await connectApp("read");
    const [connection] = await server.asUid(uid).oauth.listConnections.query();
    await server.asUid(uid).oauth.revokeConnection.mutate({ id: connection.id });
    const connectionRef = server.firestore.collection("oauthConnections").doc(connection.id);
    const purgeAt = (await connectionRef.get()).get("purgeAt") as Timestamp;
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
    expect(Math.abs(purgeAt.toMillis() - Date.now() - thirtyDaysMs)).toBeLessThan(60_000);

    await removeExpiredOauthRows(server.firestore, Date.now());
    expect(await exists(connectionRef)).toBe(true);
    await removeExpiredOauthRows(server.firestore, Date.now() + thirtyDaysMs + 60_000);
    expect(await exists(connectionRef)).toBe(false);
  });

  it.each<[string, (baseUrl: string) => Promise<Response>]>([
    ["an MCP call", (baseUrl) => postMcp(undefined, {}, baseUrl)],
    [
      "a token request",
      (baseUrl) =>
        fetch(`${baseUrl}/oauth/token`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams(refreshForm("vega_ort_unknown")),
        }),
    ],
  ])("sweeps on %s, not only when someone starts a sign-in", async (_case, sendRequest) => {
    const expiredRequestRef = await seedPurgeableRequest();
    const fresh = await bootTestServer({ fetchClientDocument: fetchPublishedDocument });
    try {
      await sendRequest(fresh.url);
      await vi.waitFor(async () => expect(await exists(expiredRequestRef)).toBe(false));
    } finally {
      await fresh.close();
    }
  });

  it("admits only one of two racing requests for the last pending slot", async () => {
    const requests = server.firestore.collection("oauthRequests");
    const existing = await requests.orderBy("expiresAt").get();
    const seed = server.firestore.batch();
    for (const pending of existing.docs) seed.delete(pending.ref);
    const waiting = Array.from({ length: PENDING_REQUEST_LIMIT - 1 }, () => requests.doc());
    const expiryMs = Date.now() + 600_000;
    for (const requestRef of waiting) {
      seed.set(requestRef, {
        expiresAt: new Date(expiryMs).toISOString(),
        purgeAt: Timestamp.fromMillis(expiryMs),
      });
    }
    await seed.commit();

    const other = await bootTestServer({ fetchClientDocument: fetchPublishedDocument });
    try {
      const state = `flood-${randomUUID()}`;
      const responses = await Promise.all([authorize({ state }), authorize({ state }, other.url)]);
      expect(responses.map(({ status }) => status)).toEqual([302, 302]);
      const redirects = responses.map(
        (response) => new URL(response.headers.get("location") ?? ""),
      );
      const refusal = redirects.find(({ origin }) => origin === new URL(CLAUDE_REDIRECT).origin);
      expect(refusal?.pathname).toBe(new URL(CLAUDE_REDIRECT).pathname);
      expect(Object.fromEntries(refusal?.searchParams ?? [])).toEqual({
        error: "temporarily_unavailable",
        state,
        iss: ISSUER,
      });
      expect(await countRequestsWithState(state)).toBe(1);

      const expired = waiting[0];
      const expiredAt = toPast(1000);
      await expired.update({ expiresAt: expiredAt, purgeAt: purgeable() });
      await startConsent();
      expect(await exists(expired)).toBe(false);
      expect((await requests.orderBy("expiresAt").count().get()).data().count).toBe(
        PENDING_REQUEST_LIMIT,
      );
    } finally {
      await other.close();
      const pending = await requests.orderBy("expiresAt").get();
      const clear = server.firestore.batch();
      for (const row of pending.docs) clear.delete(row.ref);
      await clear.commit();
    }
  });

  it("limits sign-in starts to 10 a minute per caller address", async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 11; attempt += 1) {
      const url = new URL("/oauth/authorize", server.url);
      url.searchParams.set("client_id", "https://evil.test/client.json");
      const response = await fetch(url, { headers: { "X-Forwarded-For": "203.0.113.78" } });
      statuses.push(response.status);
    }
    expect(statuses.slice(0, 10).every((status) => status === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});

describe("the Origin header on /mcp", () => {
  it("lets a server-to-server call with no Origin through to the token check", async () => {
    const { tokens } = await connectApp("read");
    expect((await postMcp()).status).toBe(401);
    expect((await postMcp(tokens.access_token)).status).toBe(200);
  });

  it.each([
    "https://evil.test",
    "https://claude.ai",
    "https://chatgpt.com",
    "null",
  ])("refuses a call that names %s as its Origin, valid token or not", async (origin) => {
    const { tokens } = await connectApp("read");
    const response = await postMcp(tokens.access_token, { Origin: origin });
    expect(response.status).toBe(403);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("with OAuth off", () => {
  let plainServer: TestServer;

  beforeAll(async () => {
    plainServer = await bootTestServer({ configOverride: { publicBaseUrl: "" } });
  });

  afterAll(async () => {
    await plainServer?.close();
  });

  it.each([
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server",
    "/oauth/authorize",
  ])("serves nothing at %s", async (path) => {
    expect((await fetch(`${plainServer.url}${path}`, { redirect: "manual" })).status).toBe(404);
  });

  it("has no token endpoint", async () => {
    const response = await fetch(`${plainServer.url}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(refreshForm("vega_ort_unknown")),
    });
    expect(response.status).toBe(404);
  });

  it("challenges /mcp the way it did before OAuth and still takes a personal token", async () => {
    const challenge = await postMcp(undefined, {}, plainServer.url);
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get("www-authenticate")).toBe('Bearer realm="vega"');

    const personal = await createAccessToken(
      plainServer.firestore,
      randomUUID(),
      { name: "Claude Code", timeZone: "UTC", scope: "read" },
      new Date().toISOString(),
    );
    expect((await postMcp(personal.token, {}, plainServer.url)).status).toBe(200);
  });

  it("does not accept an OAuth access token another instance issued", async () => {
    const { tokens } = await connectApp("read");
    expect((await postMcp(tokens.access_token, {}, plainServer.url)).status).toBe(401);
  });
});

describe("with real Firebase ID token checks", () => {
  it("never accepts an OAuth access token as a sign-in", async () => {
    const { tokens } = await connectApp("write");
    const strictServer = await bootTestServer({ useAdminVerifier: true });
    try {
      await expect(
        strictServer.asUid(tokens.access_token).oauth.listConnections.query(),
      ).rejects.toMatchObject({ data: { code: "UNAUTHORIZED" } });
    } finally {
      await strictServer.close();
    }
  });
});
