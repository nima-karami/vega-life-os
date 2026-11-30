import { describe, expect, it } from "vitest";
import {
  type CodeExchangeInput,
  judgeCodeExchange,
  judgeRefresh,
  type RefreshInput,
} from "../grant-rules";
import type { StoredCode, StoredConnection, StoredToken } from "../stored-rows";

const NOW_MS = Date.parse("2026-11-29T12:00:00.000Z");
const RESOURCE = "https://api.vega.example/mcp";
const CLIENT_ID = "https://claude.ai/oauth/mcp-oauth-client-metadata";
const REDIRECT_URI = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

const toIso = (timeMs: number) => new Date(timeMs).toISOString();

const connection: StoredConnection = {
  id: "oac_test",
  uid: "owner",
  clientId: CLIENT_ID,
  clientName: "Claude",
  scope: "write",
  timeZone: "America/Toronto",
  resource: RESOURCE,
  createdAt: toIso(NOW_MS - 1000),
  lastUsedAt: null,
  revokedAt: null,
  purgeAt: null,
};

const storedCode: StoredCode = {
  uid: "owner",
  connectionId: connection.id,
  clientId: CLIENT_ID,
  codeChallenge: CHALLENGE,
  redirectUri: REDIRECT_URI,
  resource: RESOURCE,
  expiresAt: toIso(NOW_MS + 60_000),
  usedAt: null,
  successorSeed: null,
  purgeAt: null,
};

const spendAt = (usedAtMs: number): StoredCode => ({
  ...storedCode,
  usedAt: toIso(usedAtMs),
  successorSeed: "seed",
});

const codeInput: CodeExchangeInput = {
  code: "vega_oac_code",
  codeVerifier: VERIFIER,
  clientId: CLIENT_ID,
  redirectUri: REDIRECT_URI,
  resource: RESOURCE,
};

describe("authorization code exchange", () => {
  it("issues the connection's scope for a matching request", () => {
    expect(judgeCodeExchange(storedCode, connection, codeInput, NOW_MS)).toEqual({
      action: "issue",
      scope: "write",
    });
  });

  it("accepts a request that leaves out redirect_uri and resource (OAuth 2.1)", () => {
    const bare = { ...codeInput, redirectUri: null, resource: null };
    expect(judgeCodeExchange(storedCode, connection, bare, NOW_MS).action).toBe("issue");
  });

  it.each<[string, Partial<CodeExchangeInput>]>([
    ["a wrong verifier", { codeVerifier: `${VERIFIER.slice(0, -1)}A` }],
    ["another client", { clientId: "https://chatgpt.com/oauth/client.json" }],
    ["another redirect_uri", { redirectUri: "https://claude.ai/api/mcp/other" }],
    ["another resource", { resource: "https://other.example/mcp" }],
  ])("rejects %s", (_case, change) => {
    expect(judgeCodeExchange(storedCode, connection, { ...codeInput, ...change }, NOW_MS)).toEqual({
      action: "reject",
    });
  });

  it("rejects a code at the instant it expires", () => {
    const expired = { ...storedCode, expiresAt: toIso(NOW_MS) };
    expect(judgeCodeExchange(expired, connection, codeInput, NOW_MS).action).toBe("reject");
  });

  it("rejects an unknown code", () => {
    expect(judgeCodeExchange(undefined, undefined, codeInput, NOW_MS).action).toBe("reject");
  });

  it("replays the same pair to a retry inside the 10 second grace window", () => {
    expect(judgeCodeExchange(spendAt(NOW_MS - 10_000), connection, codeInput, NOW_MS)).toEqual({
      action: "replay",
      scope: "write",
      seed: "seed",
      issuedAtMs: NOW_MS - 10_000,
    });
  });

  it("revokes the connection when a used code comes back after the grace window", () => {
    expect(judgeCodeExchange(spendAt(NOW_MS - 10_001), connection, codeInput, NOW_MS).action).toBe(
      "revoke",
    );
  });

  it("replays a used code that expired inside the grace window", () => {
    const spent = { ...spendAt(NOW_MS - 2000), expiresAt: toIso(NOW_MS - 1000) };
    expect(judgeCodeExchange(spent, connection, codeInput, NOW_MS).action).toBe("replay");
  });

  it.each<[string, Partial<CodeExchangeInput>]>([
    ["a wrong verifier", { codeVerifier: `${VERIFIER.slice(0, -1)}A` }],
    ["another client", { clientId: "https://chatgpt.com/oauth/client.json" }],
    ["another redirect_uri", { redirectUri: "https://claude.ai/api/mcp/other" }],
    ["another resource", { resource: "https://other.example/mcp" }],
  ])("a used code replayed with %s is rejected and revokes nothing", (_case, change) => {
    const replay = { ...codeInput, ...change };
    for (const usedAtMs of [NOW_MS - 1000, NOW_MS - 60_000]) {
      expect(judgeCodeExchange(spendAt(usedAtMs), connection, replay, NOW_MS)).toEqual({
        action: "reject",
      });
    }
  });

  it("rejects a code whose connection is already revoked", () => {
    const revoked = { ...connection, revokedAt: toIso(NOW_MS - 1) };
    expect(judgeCodeExchange(storedCode, revoked, codeInput, NOW_MS).action).toBe("reject");
  });
});

const refreshRow: StoredToken = {
  connectionId: connection.id,
  kind: "refresh",
  expiresAt: toIso(NOW_MS + 1000),
  rotatedAt: null,
  successorSeed: null,
  purgeAt: null,
};

const refreshInput: RefreshInput = {
  refreshToken: "vega_ort_token",
  clientId: CLIENT_ID,
  resource: RESOURCE,
};

const retireAt = (rotatedAtMs: number): StoredToken => ({
  ...refreshRow,
  rotatedAt: toIso(rotatedAtMs),
  successorSeed: "seed",
});

describe("refresh token rotation", () => {
  it("rotates a live token", () => {
    expect(judgeRefresh(refreshRow, connection, refreshInput, NOW_MS)).toEqual({
      action: "issue",
      scope: "write",
    });
  });

  it("rotates when the client sends neither client_id nor resource", () => {
    const bare = { ...refreshInput, clientId: null, resource: null };
    expect(judgeRefresh(refreshRow, connection, bare, NOW_MS).action).toBe("issue");
  });

  it("replays the same successor inside the 10 second grace window", () => {
    expect(judgeRefresh(retireAt(NOW_MS - 10_000), connection, refreshInput, NOW_MS)).toEqual({
      action: "replay",
      scope: "write",
      seed: "seed",
      issuedAtMs: NOW_MS - 10_000,
    });
  });

  it("revokes the connection when a retired token returns after the grace window", () => {
    expect(judgeRefresh(retireAt(NOW_MS - 10_001), connection, refreshInput, NOW_MS).action).toBe(
      "revoke",
    );
  });

  it.each<[string, StoredToken | undefined, StoredConnection | undefined, RefreshInput]>([
    ["an unknown token", undefined, undefined, refreshInput],
    ["an access token", { ...refreshRow, kind: "access" }, connection, refreshInput],
    ["an expired token", { ...refreshRow, expiresAt: toIso(NOW_MS) }, connection, refreshInput],
    [
      "a revoked connection",
      refreshRow,
      { ...connection, revokedAt: toIso(NOW_MS - 1) },
      refreshInput,
    ],
    ["a connection that is gone", refreshRow, undefined, refreshInput],
    [
      "another client",
      refreshRow,
      connection,
      { ...refreshInput, clientId: "https://chatgpt.com/oauth/client.json" },
    ],
    [
      "another resource",
      refreshRow,
      connection,
      { ...refreshInput, resource: "https://other.example/mcp" },
    ],
  ])("rejects %s without revoking", (_case, stored, owner, input) => {
    expect(judgeRefresh(stored, owner, input, NOW_MS)).toEqual({ action: "reject" });
  });

  it("does not let another client's retry revoke the connection", () => {
    const foreign = { ...refreshInput, clientId: "https://chatgpt.com/oauth/client.json" };
    expect(judgeRefresh(retireAt(NOW_MS - 60_000), connection, foreign, NOW_MS).action).toBe(
      "reject",
    );
  });
});
