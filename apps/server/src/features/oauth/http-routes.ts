import type { Hono } from "hono";
import { handleAuthorizeRequest, type OauthHttpDeps } from "./authorize";
import { createExpiredRowSweeper } from "./cleanup";
import { buildAuthorizationServerMetadata, buildProtectedResourceMetadata } from "./metadata";
import { createRateLimiter, type RateLimiter, readClientAddress } from "./rate-limit";
import { handleTokenRequest } from "./token-endpoint";

const ONE_MINUTE_MS = 60 * 1000;
const METADATA_LIMIT = { limit: 120, windowMs: ONE_MINUTE_MS };
const AUTHORIZE_LIMIT = { limit: 30, windowMs: ONE_MINUTE_MS };
const TOKEN_LIMIT = { limit: 60, windowMs: ONE_MINUTE_MS };

type RequestHandler = (request: Request) => Response | Promise<Response>;

function limitByAddress(readRetryAfter: RateLimiter, handle: RequestHandler): RequestHandler {
  return (request) => {
    const retryAfterSeconds = readRetryAfter(readClientAddress(request));
    if (retryAfterSeconds === null) return handle(request);
    return new Response(null, {
      status: 429,
      headers: { "Retry-After": String(retryAfterSeconds), "Cache-Control": "no-store" },
    });
  };
}

export function registerOauthRoutes(app: Hono, deps: OauthHttpDeps): void {
  const sweepExpiredRows = createExpiredRowSweeper(deps.firestore, deps.now);
  const limitMetadata = createRateLimiter(METADATA_LIMIT, deps.now);
  const serveResourceMetadata = limitByAddress(limitMetadata, () =>
    Response.json(buildProtectedResourceMetadata(deps.server)),
  );
  const serveServerMetadata = limitByAddress(limitMetadata, () =>
    Response.json(buildAuthorizationServerMetadata(deps.server)),
  );
  const authorize = limitByAddress(createRateLimiter(AUTHORIZE_LIMIT, deps.now), (request) => {
    sweepExpiredRows();
    return handleAuthorizeRequest(request, deps);
  });
  const issueToken = limitByAddress(createRateLimiter(TOKEN_LIMIT, deps.now), (request) =>
    handleTokenRequest(request, deps),
  );

  app.get("/.well-known/oauth-protected-resource", (c) => serveResourceMetadata(c.req.raw));
  app.get("/.well-known/oauth-protected-resource/mcp", (c) => serveResourceMetadata(c.req.raw));
  app.get("/.well-known/oauth-authorization-server", (c) => serveServerMetadata(c.req.raw));
  app.get("/oauth/authorize", (c) => authorize(c.req.raw));
  app.post("/oauth/token", (c) => issueToken(c.req.raw));
}
