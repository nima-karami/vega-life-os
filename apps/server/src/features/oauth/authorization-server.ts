import type { ServerConfig } from "../../core/config";

/** The fixed public identity of this OAuth server; it never comes from a request header. */
export type AuthorizationServer = {
  issuer: string;
  resource: string;
  consentUrl: string;
};

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname);
}

function parseOrigin(raw: string): string | null {
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  const isSecure =
    url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname));
  const isBareOrigin =
    url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  return isSecure && isBareOrigin ? url.origin : null;
}

export function buildAuthorizationServer(
  config: Pick<ServerConfig, "publicBaseUrl" | "webAppUrl">,
): AuthorizationServer | null {
  const issuer = parseOrigin(config.publicBaseUrl);
  const webOrigin = parseOrigin(config.webAppUrl);
  if (issuer === null || webOrigin === null) return null;
  return { issuer, resource: `${issuer}/mcp`, consentUrl: `${webOrigin}/connect` };
}

/** RFC 8707 comparison form: lower-cased scheme and host, no trailing slash, no fragment. */
export function canonicalizeResource(raw: string): string | null {
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.hash || url.username || url.password) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}${url.search}`;
}

export function isSameResource(raw: string, resource: string): boolean {
  return canonicalizeResource(raw) === resource;
}
