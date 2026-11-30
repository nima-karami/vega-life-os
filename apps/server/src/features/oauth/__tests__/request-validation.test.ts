import { describe, expect, it } from "vitest";
import {
  buildAuthorizationServer,
  canonicalizeResource,
  isSameResource,
} from "../authorization-server";
import {
  buildAuthorizationServerMetadata,
  buildProtectedResourceMetadata,
  getResourceMetadataUrl,
} from "../metadata";
import { isCodeChallenge, isPkceVerifierValid } from "../pkce";
import { createRateLimiter, readClientAddress } from "../rate-limit";
import { isRegisteredRedirect } from "../redirect-match";
import { deriveSuccessorPair, generateTokenPair } from "../token-codec";

const RFC_VERIFIER = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const RFC_CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

describe("PKCE S256", () => {
  it("accepts the RFC 7636 appendix B pair", () => {
    expect(isPkceVerifierValid(RFC_VERIFIER, RFC_CHALLENGE)).toBe(true);
  });

  it.each([
    ["another verifier", `${RFC_VERIFIER.slice(0, -1)}A`, RFC_CHALLENGE],
    ["a verifier under 43 characters", "short", RFC_CHALLENGE],
    ["a verifier with a forbidden character", `${RFC_VERIFIER.slice(0, -1)}+`, RFC_CHALLENGE],
    ["the plain method, where challenge equals verifier", RFC_VERIFIER, RFC_VERIFIER],
    ["a truncated challenge", RFC_VERIFIER, RFC_CHALLENGE.slice(0, 20)],
  ])("rejects %s", (_case, verifier, challenge) => {
    expect(isPkceVerifierValid(verifier, challenge)).toBe(false);
  });

  it("recognises only a 43-character base64url challenge", () => {
    expect(isCodeChallenge(RFC_CHALLENGE)).toBe(true);
    expect(isCodeChallenge(`${RFC_CHALLENGE}=`)).toBe(false);
    expect(isCodeChallenge("")).toBe(false);
  });
});

describe("redirect matching", () => {
  const registered = [
    "https://claude.ai/api/mcp/auth_callback",
    "http://localhost/callback",
    "http://127.0.0.1/callback",
  ];

  it.each([
    "https://claude.ai/api/mcp/auth_callback",
    "http://localhost:53124/callback",
    "http://127.0.0.1:8080/callback",
    "http://localhost/callback",
  ])("accepts %s", (requested) => {
    expect(isRegisteredRedirect(requested, registered)).toBe(true);
  });

  it.each([
    ["a different path", "https://claude.ai/api/mcp/other"],
    ["an added query", "https://claude.ai/api/mcp/auth_callback?next=1"],
    ["a trailing slash", "https://claude.ai/api/mcp/auth_callback/"],
    ["a port on a public host", "https://claude.ai:8443/api/mcp/auth_callback"],
    ["a look-alike host", "https://claude.ai.evil.test/api/mcp/auth_callback"],
    ["credentials in the URL", "https://claude.ai@evil.test/api/mcp/auth_callback"],
    ["a fragment", "https://claude.ai/api/mcp/auth_callback#x"],
    ["plain http on a public host", "http://claude.ai/api/mcp/auth_callback"],
    ["a loopback path that is not registered", "http://localhost:53124/other"],
    ["a loopback host that is not registered", "http://[::1]:53124/callback"],
    ["https on loopback", "https://localhost:53124/callback"],
    ["a host that only starts with localhost", "http://localhost.evil.test/callback"],
    ["something that is not a URL", "callback"],
  ])("rejects %s", (_case, requested) => {
    expect(isRegisteredRedirect(requested, registered)).toBe(false);
  });

  it("never treats a registered public http URI as a loopback wildcard", () => {
    expect(isRegisteredRedirect("http://evil.test:1/callback", ["http://evil.test/callback"])).toBe(
      false,
    );
  });
});

describe("authorization server identity", () => {
  const config = { publicBaseUrl: "https://api.vega.example", webAppUrl: "https://vega.example/" };

  it("derives the issuer, the MCP resource and the consent page from configuration", () => {
    expect(buildAuthorizationServer(config)).toEqual({
      issuer: "https://api.vega.example",
      resource: "https://api.vega.example/mcp",
      consentUrl: "https://vega.example/connect",
    });
  });

  it.each([
    ["an unset base URL", ""],
    ["plain http on a public host", "http://api.vega.example"],
    ["a base URL with a path", "https://api.vega.example/v1"],
    ["a base URL with credentials", "https://user:pass@api.vega.example"],
  ])("stays off for %s", (_case, publicBaseUrl) => {
    expect(buildAuthorizationServer({ ...config, publicBaseUrl })).toBeNull();
  });

  it("allows plain http only on loopback, for local development", () => {
    expect(
      buildAuthorizationServer({
        publicBaseUrl: "http://localhost:8787",
        webAppUrl: "http://localhost:5180",
      })?.resource,
    ).toBe("http://localhost:8787/mcp");
  });

  it("publishes metadata whose issuer and resource agree", () => {
    const server = buildAuthorizationServer(config);
    if (server === null) throw new Error("expected a configured server");
    const resourceMetadata = buildProtectedResourceMetadata(server);
    const serverMetadata = buildAuthorizationServerMetadata(server);

    expect(resourceMetadata.authorization_servers).toEqual([serverMetadata.issuer]);
    expect(resourceMetadata.resource).toBe(server.resource);
    expect(getResourceMetadataUrl(server)).toBe(
      "https://api.vega.example/.well-known/oauth-protected-resource/mcp",
    );
    expect(serverMetadata).toMatchObject({
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      token_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
    });
  });
});

describe("resource binding", () => {
  const resource = "https://api.vega.example/mcp";

  it.each([
    resource,
    "https://api.vega.example/mcp/",
    "HTTPS://API.VEGA.EXAMPLE/mcp",
    "https://api.vega.example:443/mcp",
  ])("treats %s as this server", (sent) => {
    expect(isSameResource(sent, resource)).toBe(true);
  });

  it.each([
    "https://api.vega.example",
    "https://api.vega.example/mcp/extra",
    "https://api.vega.example/mcp?tenant=1",
    "https://api.vega.example/mcp#fragment",
    "https://other.example/mcp",
    "http://api.vega.example/mcp",
    "/mcp",
  ])("treats %s as another resource", (sent) => {
    expect(isSameResource(sent, resource)).toBe(false);
  });

  it("refuses to canonicalise a resource with a fragment", () => {
    expect(canonicalizeResource("https://api.vega.example/mcp#x")).toBeNull();
  });
});

describe("refresh token succession", () => {
  it("derives the same pair for the same retired token and seed", () => {
    const { refreshToken } = generateTokenPair();
    expect(deriveSuccessorPair(refreshToken, "seed-a")).toEqual(
      deriveSuccessorPair(refreshToken, "seed-a"),
    );
  });

  it("derives an unrelated pair for another seed or another token", () => {
    const { refreshToken } = generateTokenPair();
    const pair = deriveSuccessorPair(refreshToken, "seed-a");
    expect(deriveSuccessorPair(refreshToken, "seed-b")).not.toEqual(pair);
    expect(deriveSuccessorPair(generateTokenPair().refreshToken, "seed-a")).not.toEqual(pair);
    expect(pair.accessToken.startsWith("vega_oat_")).toBe(true);
    expect(pair.refreshToken.startsWith("vega_ort_")).toBe(true);
    expect(pair.accessToken.slice(9)).not.toBe(pair.refreshToken.slice(9));
  });
});

describe("rate limiting", () => {
  it("allows the limit, then reports the seconds left in the window", () => {
    let nowMs = 0;
    const readRetryAfter = createRateLimiter({ limit: 2, windowMs: 60_000 }, () => nowMs);

    expect(readRetryAfter("a")).toBeNull();
    expect(readRetryAfter("a")).toBeNull();
    nowMs = 15_000;
    expect(readRetryAfter("a")).toBe(45);
    expect(readRetryAfter("b")).toBeNull();
    nowMs = 60_000;
    expect(readRetryAfter("a")).toBeNull();
  });

  it("keys on the address the front end appended, not one the caller wrote", () => {
    const request = new Request("https://api.vega.example/oauth/token", {
      headers: { "X-Forwarded-For": "10.0.0.1, 203.0.113.9" },
    });
    expect(readClientAddress(request)).toBe("203.0.113.9");
    expect(readClientAddress(new Request("https://api.vega.example/oauth/token"))).toBe("direct");
  });
});
