import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { OAUTH_CONNECTION_LIMIT } from "@vega/shared";
import type { DocumentReference } from "firebase-admin/firestore";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { bootTestServer, type TestServer } from "../../../test/harness";
import { hashAccessToken } from "../../access-tokens/token-codec";
import { createAccessToken, revokeAccessToken } from "../../access-tokens/token-store";
import { removeExpiredOauthRows } from "../cleanup";
import type { TokenResponse } from "../token-grants";

const ISSUER = "https://api.vega.example";
const RESOURCE = `${ISSUER}/mcp`;
const CONSENT_PAGE = "https://app.vega.example/connect";
const CLAUDE_CLIENT = "https://claude.ai/oauth/mcp-client-metadata";
const CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const CLAUDE_CODE_CLIENT = "https://claude.ai/oauth/claude-code-client-metadata";
const CHATGPT_CLIENT = "https://chatgpt.com/oauth/client.json";
const CHATGPT_REDIRECT = "https://chatgpt.com/connector_platform_oauth_redirect";
const MISLABELLED_CLIENT = "https://claude.ai/oauth/mislabelled";
const UNREACHABLE_CLIENT = "https://claude.ai/oauth/unreachable";
const WRITE_TOOL = "create_record";
const READ_TOOLS = ["describe_collection", "get_day", "get_overview", "get_record", "list_records"];

const clientDocuments: Record<string, unknown> = {
  [CLAUDE_CLIENT]: {
    client_id: CLAUDE_CLIENT,
    client_name: "Claude",
    redirect_uris: [CLAUDE_REDIRECT],
    token_endpoint_auth_method: "none",
  },
  [CLAUDE_CODE_CLIENT]: {
    client_id: CLAUDE_CODE_CLIENT,
    client_name: "Claude Code",
    redirect_uris: ["http://localhost/callback", "http://127.0.0.1/callback"],
  },
  [CHATGPT_CLIENT]: {
    client_id: CHATGPT_CLIENT,
    client_name: "ChatGPT",
    redirect_uris: [CHATGPT_REDIRECT],
  },
  [MISLABELLED_CLIENT]: {
    client_id: CLAUDE_CLIENT,
    redirect_uris: [CLAUDE_REDIRECT],
  },
};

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

function authorize(overrides: AuthorizeParameters = {}, callerAddress = nextCallerAddress()) {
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
  const url = new URL("/oauth/authorize", server.url);
  for (const [name, value] of Object.entries(parameters)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  return fetch(url, { redirect: "manual", headers: { "X-Forwarded-For": callerAddress } });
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

function postMcp(token?: string) {
  return fetch(`${server.url}/mcp`, {
    method: "POST",
    headers: {
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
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

async function countRequestsOfClient(clientId: string): Promise<number> {
  const requests = await server.firestore
    .collection("oauthRequests")
    .where("clientId", "==", clientId)
    .get();
  return requests.size;
}

beforeAll(async () => {
  server = await bootTestServer({
    fetchClientDocument: async (url) => {
      if (!(url.href in clientDocuments)) throw new Error("unreachable");
      return clientDocuments[url.href];
    },
  });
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
  it("AC3: a claude.ai-shaped client gets a token that lists the tools", async () => {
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

  it("a reused code fails with invalid_grant and takes its connection down", async () => {
    const { tokens, code, verifier, uid } = await connectApp("read");

    await expectInvalidGrant(await requestToken(codeForm(code, verifier)));
    expect(await countTokensOfUser(uid)).toBe(2);
    expect((await postMcp(tokens.access_token)).status).toBe(401);
    await expectInvalidGrant(await requestToken(refreshForm(tokens.refresh_token)));
  });

  it("two exchanges racing for one code issue exactly one pair", async () => {
    const uid = randomUUID();
    const { code, verifier } = await approveToCode(uid, "read");

    const statuses = await Promise.all(
      [1, 2].map(async () => (await requestToken(codeForm(code, verifier))).status),
    );
    expect(statuses.sort()).toEqual([200, 400]);
    expect(await countTokensOfUser(uid)).toBe(2);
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
      .update({ rotatedAt: new Date(Date.now() - 11_000).toISOString() });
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
  it.each<[string, AuthorizeParameters, string]>([
    [
      "a client_id off the allowlist",
      { client_id: "https://evil.test/client.json" },
      "https://evil.test/client.json",
    ],
    [
      "a client document that names another client_id",
      { client_id: MISLABELLED_CLIENT },
      MISLABELLED_CLIENT,
    ],
    [
      "a client document that cannot be fetched",
      { client_id: UNREACHABLE_CLIENT },
      UNREACHABLE_CLIENT,
    ],
    [
      "a redirect_uri the client never registered",
      { redirect_uri: "https://evil.test/callback" },
      CLAUDE_CLIENT,
    ],
    [
      "a look-alike redirect host",
      { redirect_uri: "https://claude.ai.evil.test/api/mcp/auth_callback" },
      CLAUDE_CLIENT,
    ],
    ["a missing redirect_uri", { redirect_uri: undefined }, CLAUDE_CLIENT],
  ])("%s gets an error page, no redirect and no stored request", async (_case, change, clientId) => {
    const state = `rejected-${randomUUID()}`;
    const response = await authorize({ ...change, state });

    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const page = await response.text();
    expect(page).not.toContain("evil.test");
    const stored = await server.firestore
      .collection("oauthRequests")
      .where("state", "==", state)
      .get();
    expect(stored.size).toBe(0);
    if (clientId !== CLAUDE_CLIENT) expect(await countRequestsOfClient(clientId)).toBe(0);
  });

  it.each<[string, AuthorizeParameters, string]>([
    ["a response type other than code", { response_type: "token" }, "unsupported_response_type"],
    ["no code challenge", { code_challenge: undefined }, "invalid_request"],
    ["the plain challenge method", { code_challenge_method: "plain" }, "invalid_request"],
    ["no state", { state: undefined }, "invalid_request"],
    ["no resource", { resource: undefined }, "invalid_target"],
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
    const stored = await server.firestore
      .collection("oauthRequests")
      .where("state", "==", state)
      .get();
    expect(stored.size).toBe(0);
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
      .update({ expiresAt: new Date(Date.now() - 1000).toISOString() });
    await expect(owner.oauth.getRequest.query({ id: expiredId })).rejects.toMatchObject({
      data: { code: "NOT_FOUND" },
    });
    await expect(owner.oauth.approve.mutate({ id: expiredId, ...approval })).rejects.toMatchObject({
      data: { code: "NOT_FOUND" },
    });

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

  it("removes expired requests, codes and tokens, and keeps live ones", async () => {
    const { tokens, code } = await connectApp("read");
    const liveRequestId = await startConsent();
    const expiredRequestId = await startConsent();
    const past = new Date(Date.now() - 1000).toISOString();
    const codeRef = server.firestore.collection("oauthCodes").doc(hashAccessToken(code));
    const accessRef = server.firestore
      .collection("oauthTokens")
      .doc(hashAccessToken(tokens.access_token));
    const refreshRef = server.firestore
      .collection("oauthTokens")
      .doc(hashAccessToken(tokens.refresh_token));
    const requests = server.firestore.collection("oauthRequests");
    await Promise.all([
      codeRef.update({ expiresAt: past }),
      accessRef.update({ expiresAt: past }),
      requests.doc(expiredRequestId).update({ expiresAt: past }),
    ]);

    expect(await removeExpiredOauthRows(server.firestore, Date.now())).toBeGreaterThanOrEqual(3);

    const exists = async (ref: DocumentReference) => (await ref.get()).exists;
    expect(await exists(codeRef)).toBe(false);
    expect(await exists(accessRef)).toBe(false);
    expect(await exists(requests.doc(expiredRequestId))).toBe(false);
    expect(await exists(refreshRef)).toBe(true);
    expect(await exists(requests.doc(liveRequestId))).toBe(true);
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
