import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { SCHEMA_HASH } from "@vega/shared";
import type { Firestore } from "firebase-admin/firestore";
import { Hono } from "hono";
import { compress } from "hono/compress";
import { cors } from "hono/cors";
import { readBearerToken, readCorsOrigins } from "./core/http";
import { type ReconcileDeps, runReconcileAll } from "./features/calendar/reconcile";
import { handleWebhook, readWebhookHeaders } from "./features/calendar/webhook";
import { handleMcpRequest, type McpHttpDeps } from "./features/mcp/http-handler";
import type { AuthorizationServer } from "./features/oauth/authorization-server";
import type { OauthHttpDeps } from "./features/oauth/authorize";
import { createExpiredRowSweeper } from "./features/oauth/cleanup";
import { registerOauthRoutes } from "./features/oauth/http-routes";
import { getResourceMetadataUrl } from "./features/oauth/metadata";
import type { CalendarContext, ContextFactory } from "./trpc/context";
import { appRouter } from "./trpc/router";

export type OidcVerifier = (token: string | null) => Promise<boolean>;

export type AppDeps = {
  createContext: ContextFactory;
  firestore: Firestore;
  calendar: CalendarContext;
  verifyOidc: OidcVerifier;
  mcp: Omit<McpHttpDeps, "firestore" | "calendar" | "corsOrigins" | "resourceMetadataUrl">;
  /** A null server leaves OAuth off: no endpoints, and `/mcp` takes personal tokens only. */
  oauth: Pick<OauthHttpDeps, "loadClientMetadata" | "now"> & {
    server: AuthorizationServer | null;
  };
};

const COMPRESS_THRESHOLD_BYTES = 1024;

/** A streamed or event-stream body must pass through untouched. */
function isWholeJsonBody(response: Response): boolean {
  const contentType = response.headers.get("Content-Type") ?? "";
  return (
    Boolean(response.body) &&
    !response.headers.has("Transfer-Encoding") &&
    contentType.startsWith("application/json")
  );
}

/** tRPC sends no Content-Length, and without one `compress` cannot tell a tiny body to skip. */
async function withContentLength(response: Response): Promise<Response> {
  if (!isWholeJsonBody(response)) return response;
  const body = await response.arrayBuffer();
  const headers = new Headers(response.headers);
  headers.set("Content-Length", String(body.byteLength));
  return new Response(body, { status: response.status, statusText: response.statusText, headers });
}

export function buildApp(deps: AppDeps): Hono {
  const app = new Hono();
  const reconcileDeps: ReconcileDeps = {
    firestore: deps.firestore,
    getClient: deps.calendar.getClient,
    now: deps.calendar.now,
    webhookUrl: deps.calendar.webhookUrl,
  };

  app.get("/health", (c) =>
    c.json({
      ok: true,
      version: process.env.APP_VERSION || "dev",
      sha: process.env.GIT_SHA ?? "dev",
      schemaHash: SCHEMA_HASH,
    }),
  );

  const corsOrigins = readCorsOrigins();
  const { server: authorizationServer, ...oauthDeps } = deps.oauth;
  const sweepExpiredRows = authorizationServer
    ? createExpiredRowSweeper(deps.firestore, oauthDeps.now)
    : null;
  if (authorizationServer !== null && sweepExpiredRows !== null) {
    registerOauthRoutes(app, {
      ...oauthDeps,
      firestore: deps.firestore,
      server: authorizationServer,
      sweepExpiredRows,
    });
  }
  const resourceMetadataUrl = authorizationServer
    ? getResourceMetadataUrl(authorizationServer)
    : undefined;
  app.all("/mcp", (c) => {
    sweepExpiredRows?.();
    return handleMcpRequest(c.req.raw, {
      ...deps.mcp,
      firestore: deps.firestore,
      calendar: deps.calendar,
      corsOrigins,
      resourceMetadataUrl,
    });
  });

  app.use(
    "/trpc/*",
    cors({
      origin: corsOrigins,
      allowHeaders: ["Authorization", "Content-Type"],
      allowMethods: ["GET", "POST", "OPTIONS"],
      maxAge: 86400,
    }),
  );

  app.use("/trpc/*", compress({ threshold: COMPRESS_THRESHOLD_BYTES }));

  app.all("/trpc/*", async (c) =>
    withContentLength(
      await fetchRequestHandler({
        endpoint: "/trpc",
        req: c.req.raw,
        router: appRouter,
        createContext: ({ req }) => deps.createContext({ req }),
      }),
    ),
  );

  app.post("/webhooks/gcal", async (c) => {
    const result = await handleWebhook(reconcileDeps, readWebhookHeaders(c.req.raw));
    return c.json(result);
  });

  app.post("/tasks/reconcile", async (c) => {
    const authorized = await deps.verifyOidc(readBearerToken(c.req.raw));
    if (!authorized) return c.json({ error: "unauthorized" }, 401);
    const result = await runReconcileAll(reconcileDeps);
    return c.json(result);
  });

  return app;
}
