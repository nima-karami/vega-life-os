import { isLoopbackHost } from "./authorization-server";

function parseRedirect(raw: string): URL | null {
  if (!URL.canParse(raw)) return null;
  const url = new URL(raw);
  if (url.hash || url.username || url.password) return null;
  return url;
}

function isLoopbackRedirect(url: URL): boolean {
  return url.protocol === "http:" && isLoopbackHost(url.hostname);
}

function isSameLoopbackTarget(requested: URL, registered: string): boolean {
  const candidate = parseRedirect(registered);
  return (
    candidate !== null &&
    isLoopbackRedirect(candidate) &&
    candidate.hostname === requested.hostname &&
    candidate.pathname === requested.pathname &&
    candidate.search === requested.search
  );
}

/** Exact match, except that a loopback redirect may use any port (RFC 8252 §7.3). */
export function isRegisteredRedirect(requested: string, registered: readonly string[]): boolean {
  const url = parseRedirect(requested);
  if (url === null) return false;
  if (isLoopbackRedirect(url)) {
    return registered.some((candidate) => isSameLoopbackTarget(url, candidate));
  }
  return url.protocol === "https:" && registered.includes(requested);
}
