import { createServer, request as requestHttp, type Server } from "node:http";
import type { AddressInfo, LookupFunction } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createPublicOnlyLookup,
  type DocumentTransport,
  fetchClientDocument,
  readJsonDocument,
} from "../client-document-fetch";
import {
  type ClientDocumentFetcher,
  ClientMetadataError,
  createClientMetadataLoader,
  parseClientDocument,
  parseClientId,
} from "../client-metadata";
import { isPublicAddress } from "../public-address";

const CLIENT_ID = "https://claude.ai/oauth/mcp-client-metadata";
const validDocument = {
  client_id: CLIENT_ID,
  client_name: "Claude",
  redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
  token_endpoint_auth_method: "none",
};

describe("client id allowlist", () => {
  it.each([CLIENT_ID, "https://chatgpt.com/oauth/client.json"])("accepts %s", (clientId) => {
    expect(parseClientId(clientId).href).toBe(clientId);
  });

  it.each([
    ["a host off the allowlist", "https://example.com/oauth/client.json"],
    ["a subdomain of an allowed host", "https://evil.claude.ai/oauth/client.json"],
    ["an allowed host as a suffix", "https://notclaude.ai/oauth/client.json"],
    ["an allowed host in the userinfo", "https://claude.ai@evil.test/oauth/client.json"],
    ["plain http", "http://claude.ai/oauth/client.json"],
    ["a non-default port", "https://claude.ai:8443/oauth/client.json"],
    ["no document path", "https://claude.ai/"],
    ["a fragment", "https://claude.ai/oauth/client.json#x"],
    ["a non-canonical spelling", "https://CLAUDE.ai/oauth/client.json"],
    ["dot segments", "https://claude.ai/oauth/../oauth/client.json"],
    ["an IP literal", "https://127.0.0.1/oauth/client.json"],
    ["an opaque string", "claude"],
  ])("rejects %s", (_case, clientId) => {
    expect(() => parseClientId(clientId)).toThrow(ClientMetadataError);
  });
});

describe("client metadata document", () => {
  const clientUrl = new URL(CLIENT_ID);

  it("reads the name and the redirect URIs", () => {
    expect(parseClientDocument(clientUrl, validDocument)).toEqual({
      clientId: CLIENT_ID,
      clientName: "Claude",
      redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    });
  });

  it("falls back to the host when the document has no name", () => {
    const { client_name: _omitted, ...unnamed } = validDocument;
    expect(parseClientDocument(clientUrl, unnamed).clientName).toBe("claude.ai");
  });

  it.each([
    ["names another client_id", { ...validDocument, client_id: "https://claude.ai/other" }],
    ["has no redirect URIs", { ...validDocument, redirect_uris: [] }],
    [
      "wants a client secret",
      { ...validDocument, token_endpoint_auth_method: "client_secret_post" },
    ],
    ["is not an object", "<html>"],
    ["is null", null],
  ])("rejects a document that %s", (_case, document) => {
    expect(() => parseClientDocument(clientUrl, document)).toThrow(ClientMetadataError);
  });
});

describe("client metadata loader", () => {
  it("never fetches for a client id off the allowlist", async () => {
    const fetchDocument = vi.fn<ClientDocumentFetcher>();
    const loadClientMetadata = createClientMetadataLoader(fetchDocument);

    await expect(loadClientMetadata("https://example.com/client.json")).rejects.toThrow(
      ClientMetadataError,
    );
    expect(fetchDocument).not.toHaveBeenCalled();
  });

  it("caches a valid document for five minutes", async () => {
    let nowMs = 0;
    const fetchDocument = vi.fn<ClientDocumentFetcher>(async () => validDocument);
    const loadClientMetadata = createClientMetadataLoader(fetchDocument, () => nowMs);

    await loadClientMetadata(CLIENT_ID);
    nowMs = 5 * 60 * 1000 - 1;
    await loadClientMetadata(CLIENT_ID);
    expect(fetchDocument).toHaveBeenCalledTimes(1);

    nowMs = 5 * 60 * 1000;
    await loadClientMetadata(CLIENT_ID);
    expect(fetchDocument).toHaveBeenCalledTimes(2);
  });

  it("turns a fetch failure into a client error and caches nothing", async () => {
    const fetchDocument = vi
      .fn<ClientDocumentFetcher>()
      .mockRejectedValueOnce(new Error("unreachable"))
      .mockResolvedValueOnce(validDocument);
    const loadClientMetadata = createClientMetadataLoader(fetchDocument);

    await expect(loadClientMetadata(CLIENT_ID)).rejects.toThrow(ClientMetadataError);
    await expect(loadClientMetadata(CLIENT_ID)).resolves.toMatchObject({ clientName: "Claude" });
  });
});

describe("public address check", () => {
  it.each(["8.8.8.8", "160.79.104.10", "2606:4700:4700::1111"])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    "127.0.0.1",
    "127.8.8.8",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fd00::1",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
    "64:ff9b::7f00:1",
    "metadata.google.internal",
    "",
  ])("refuses %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

function runLookup(lookup: LookupFunction, all: boolean): Promise<unknown> {
  return new Promise((resolve, reject) => {
    lookup("client.example", { all }, (error, address) => {
      if (error) reject(error);
      else resolve(address);
    });
  });
}

describe("public-only DNS lookup", () => {
  const publicAddress = { address: "160.79.104.10", family: 4 };
  const metadataAddress = { address: "169.254.169.254", family: 4 };

  it("hands the socket exactly the addresses it checked", async () => {
    const lookup = createPublicOnlyLookup(async () => [publicAddress]);
    await expect(runLookup(lookup, true)).resolves.toEqual([publicAddress]);
    await expect(runLookup(lookup, false)).resolves.toBe("160.79.104.10");
  });

  it.each([
    ["a private address", [metadataAddress]],
    ["a private address hidden behind a public one", [publicAddress, metadataAddress]],
    ["loopback over IPv6", [{ address: "::1", family: 6 }]],
    ["nothing", []],
  ])("fails when the host resolves to %s", async (_case, addresses) => {
    const lookup = createPublicOnlyLookup(async () => addresses);
    await expect(runLookup(lookup, true)).rejects.toThrow(/public addresses/);
  });

  it("passes a resolver failure through", async () => {
    const lookup = createPublicOnlyLookup(async () => {
      throw new Error("ENOTFOUND");
    });
    await expect(runLookup(lookup, true)).rejects.toThrow("ENOTFOUND");
  });
});

describe("client document fetch", () => {
  let server: Server;
  let origin: string;
  let redirectTargetHits = 0;

  const transport: DocumentTransport = {
    request: requestHttp as DocumentTransport["request"],
    lookup: createPublicOnlyLookup(async () => []),
    timeoutMs: 2000,
  };

  beforeAll(async () => {
    const json = { "Content-Type": "application/json" };
    const answers: Record<string, () => [number, Record<string, string>, string]> = {
      "/document": () => [200, json, JSON.stringify(validDocument)],
      "/redirect": () => [302, { Location: "/target" }, ""],
      "/target": () => {
        redirectTargetHits += 1;
        return [200, json, JSON.stringify(validDocument)];
      },
      "/huge": () => [200, json, JSON.stringify({ padding: "x".repeat(70 * 1024) })],
      "/html": () => [200, { "Content-Type": "text/html" }, "<html></html>"],
    };
    server = createServer((incoming, outgoing) => {
      if (incoming.url === "/stall") return;
      const [status, headers, body] = answers[incoming.url ?? ""]?.() ?? [404, {}, ""];
      outgoing.writeHead(status, headers);
      outgoing.end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it("reads a JSON document", async () => {
    await expect(readJsonDocument(new URL(`${origin}/document`), transport)).resolves.toEqual(
      validDocument,
    );
  });

  it("does not follow a redirect", async () => {
    await expect(readJsonDocument(new URL(`${origin}/redirect`), transport)).rejects.toThrow(
      /did not answer 200/,
    );
    expect(redirectTargetHits).toBe(0);
  });

  it("fails on a missing document", async () => {
    await expect(readJsonDocument(new URL(`${origin}/missing`), transport)).rejects.toThrow(
      /did not answer 200/,
    );
  });

  it("stops reading past 64 KB", async () => {
    await expect(readJsonDocument(new URL(`${origin}/huge`), transport)).rejects.toThrow(
      /too large/,
    );
  });

  it("fails on a body that is not JSON", async () => {
    await expect(readJsonDocument(new URL(`${origin}/html`), transport)).rejects.toThrow();
  });

  it("gives up on a host that never answers", async () => {
    await expect(
      readJsonDocument(new URL(`${origin}/stall`), { ...transport, timeoutMs: 100 }),
    ).rejects.toThrow();
  });

  it.each([
    ["plain http", "http://claude.ai/oauth/client.json"],
    ["an IPv4 literal", "https://169.254.169.254/latest/meta-data"],
    ["an IPv6 literal", "https://[::1]/client.json"],
  ])("refuses %s before opening a socket", async (_case, url) => {
    await expect(fetchClientDocument(new URL(url))).rejects.toThrow(/https hostname/);
  });
});
