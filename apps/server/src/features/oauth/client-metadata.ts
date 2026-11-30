import { z } from "zod";

/**
 * Owner decision D1, pinned to the exact documents each app publishes. A client id is trusted
 * only when it is byte-equal to one of these; adding an app is adding a line here.
 */
const ALLOWED_CLIENT_IDS: readonly string[] = [
  "https://claude.ai/oauth/mcp-oauth-client-metadata",
  "https://claude.ai/oauth/claude-code-client-metadata",
  "https://chatgpt.com/oauth/client.json",
];

const CACHE_LIFETIME_MS = 5 * 60 * 1000;
const FAILURE_CACHE_LIFETIME_MS = 30 * 1000;
const CLIENT_NAME_LIMIT = 80;

export type ClientMetadata = {
  clientId: string;
  clientName: string;
  redirectUris: string[];
};

export type ClientDocumentFetcher = (url: URL) => Promise<unknown>;
export type ClientMetadataLoader = (clientId: string) => Promise<ClientMetadata>;

export class ClientMetadataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClientMetadataError";
  }
}

const clientDocumentSchema = z.object({
  client_id: z.string(),
  client_name: z.string().optional(),
  redirect_uris: z.array(z.string().min(1).max(2048)).min(1).max(20),
  token_endpoint_auth_method: z.string().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
});

type ClientDocument = z.infer<typeof clientDocumentSchema>;

/**
 * This server advertises `none` only, so a client must be able to act as a public client.
 * ChatGPT states a `private_key_jwt` preference but lists `none` too, and picks from the
 * overlap with the server's list, which is `none`.
 */
function canActAsPublicClient(document: ClientDocument): boolean {
  const preferred = document.token_endpoint_auth_method;
  const supported = document.token_endpoint_auth_methods_supported;
  return supported ? supported.includes("none") : preferred === undefined || preferred === "none";
}

export function parseClientId(clientId: string): URL {
  if (!ALLOWED_CLIENT_IDS.includes(clientId)) {
    throw new ClientMetadataError("client_id is not an allowed client");
  }
  return new URL(clientId);
}

export function parseClientDocument(clientUrl: URL, document: unknown): ClientMetadata {
  const parsed = clientDocumentSchema.safeParse(document);
  if (!parsed.success) throw new ClientMetadataError("client metadata document is malformed");
  if (parsed.data.client_id !== clientUrl.href) {
    throw new ClientMetadataError("client metadata document names another client_id");
  }
  if (!canActAsPublicClient(parsed.data)) {
    throw new ClientMetadataError("client cannot authenticate as a public client");
  }
  const clientName = parsed.data.client_name?.trim().slice(0, CLIENT_NAME_LIMIT);
  return {
    clientId: clientUrl.href,
    clientName: clientName || clientUrl.hostname,
    redirectUris: parsed.data.redirect_uris,
  };
}

type CachedOutcome = { expiresAtMs: number } & (
  | { metadata: ClientMetadata }
  | { failure: ClientMetadataError }
);

/** Keys are allowlisted client ids only, so the cache can never outgrow the allowlist. */
export function createClientMetadataLoader(
  fetchDocument: ClientDocumentFetcher,
  now: () => number = Date.now,
): ClientMetadataLoader {
  const cache = new Map<string, CachedOutcome>();

  const loadFresh = async (clientUrl: URL): Promise<ClientMetadata> => {
    let document: unknown;
    try {
      document = await fetchDocument(clientUrl);
    } catch {
      throw new ClientMetadataError("client metadata document could not be fetched");
    }
    return parseClientDocument(clientUrl, document);
  };

  return async (clientId) => {
    const clientUrl = parseClientId(clientId);
    const cached = cache.get(clientId);
    if (cached && cached.expiresAtMs > now()) {
      if ("failure" in cached) throw cached.failure;
      return cached.metadata;
    }
    try {
      const metadata = await loadFresh(clientUrl);
      cache.set(clientId, { metadata, expiresAtMs: now() + CACHE_LIFETIME_MS });
      return metadata;
    } catch (error) {
      if (!(error instanceof ClientMetadataError)) throw error;
      cache.set(clientId, { failure: error, expiresAtMs: now() + FAILURE_CACHE_LIFETIME_MS });
      throw error;
    }
  };
}
