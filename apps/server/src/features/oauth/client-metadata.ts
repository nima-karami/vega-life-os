import { z } from "zod";

/** Owner decision D1: only these hosts may publish a client id this server will trust. */
const ALLOWED_CLIENT_HOSTS = new Set(["claude.ai", "chatgpt.com"]);
const CACHE_LIFETIME_MS = 5 * 60 * 1000;
const CACHE_ENTRY_LIMIT = 50;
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
  token_endpoint_auth_method: z.literal("none").optional(),
});

function isPlainHttpsUrl(url: URL): boolean {
  return url.protocol === "https:" && !url.port && !url.username && !url.password && !url.hash;
}

export function parseClientId(clientId: string): URL {
  if (!URL.canParse(clientId)) throw new ClientMetadataError("client_id is not a URL");
  const url = new URL(clientId);
  if (url.href !== clientId || !isPlainHttpsUrl(url) || url.pathname === "/") {
    throw new ClientMetadataError("client_id is not a canonical https document URL");
  }
  if (!ALLOWED_CLIENT_HOSTS.has(url.hostname)) {
    throw new ClientMetadataError("client_id host is not allowed");
  }
  return url;
}

export function parseClientDocument(clientUrl: URL, document: unknown): ClientMetadata {
  const parsed = clientDocumentSchema.safeParse(document);
  if (!parsed.success) throw new ClientMetadataError("client metadata document is malformed");
  if (parsed.data.client_id !== clientUrl.href) {
    throw new ClientMetadataError("client metadata document names another client_id");
  }
  const clientName = parsed.data.client_name?.trim().slice(0, CLIENT_NAME_LIMIT);
  return {
    clientId: clientUrl.href,
    clientName: clientName || clientUrl.hostname,
    redirectUris: parsed.data.redirect_uris,
  };
}

export function createClientMetadataLoader(
  fetchDocument: ClientDocumentFetcher,
  now: () => number = Date.now,
): ClientMetadataLoader {
  const cache = new Map<string, { metadata: ClientMetadata; expiresAtMs: number }>();

  return async (clientId) => {
    const clientUrl = parseClientId(clientId);
    const cached = cache.get(clientId);
    if (cached && cached.expiresAtMs > now()) return cached.metadata;

    let document: unknown;
    try {
      document = await fetchDocument(clientUrl);
    } catch {
      throw new ClientMetadataError("client metadata document could not be fetched");
    }
    const metadata = parseClientDocument(clientUrl, document);
    if (cache.size >= CACHE_ENTRY_LIMIT) cache.clear();
    cache.set(clientId, { metadata, expiresAtMs: now() + CACHE_LIFETIME_MS });
    return metadata;
  };
}
