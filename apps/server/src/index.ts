import { serve } from "@hono/node-server";
import { buildApp } from "./app";
import { assertDbMatchesEnv, loadServerConfig } from "./core/config";
import { initAdmin } from "./core/firebase-admin";
import { combineAccessTokenResolvers } from "./features/access-tokens/grant";
import { createAccessTokenResolver } from "./features/access-tokens/token-store";
import { createGoogleClient } from "./features/calendar/google-client";
import { createOauthGateway } from "./features/calendar/oauth";
import { createOidcVerifier } from "./features/calendar/oidc";
import type { ReconcileDeps } from "./features/calendar/reconcile";
import { createReconcileScheduler } from "./features/calendar/schedule-reconcile";
import { refreshAccessToken } from "./features/calendar/token-store";
import { registerReadTools } from "./features/mcp/read-tools";
import { registerWriteTools } from "./features/mcp/write-tools";
import { buildAuthorizationServer } from "./features/oauth/authorization-server";
import { fetchClientDocument } from "./features/oauth/client-document-fetch";
import { createClientMetadataLoader } from "./features/oauth/client-metadata";
import { createOauthTokenResolver } from "./features/oauth/connection-store";
import { type CalendarContext, createAdminVerifier, makeCreateContext } from "./trpc/context";

const config = loadServerConfig();
assertDbMatchesEnv(config);

const { firestore, auth } = initAdmin(config);

const { publicBaseUrl } = config;
const authorizationServer = buildAuthorizationServer(config);
if (authorizationServer === null) {
  console.warn("oauth is off: PUBLIC_BASE_URL and WEB_APP_URL must each be a bare https origin");
}
const gateway = createOauthGateway(config.oauth);
const tokenDeps = { firestore, gateway, config };

const reconcileDeps: ReconcileDeps = {
  firestore,
  getClient: async (uid) => createGoogleClient(await refreshAccessToken(tokenDeps, uid)),
  now: () => new Date().toISOString(),
  webhookUrl: `${publicBaseUrl}/webhooks/gcal`,
};
const reconcileScheduler = createReconcileScheduler(reconcileDeps);

const calendar: CalendarContext = {
  gateway,
  getClient: reconcileDeps.getClient,
  now: reconcileDeps.now,
  webhookUrl: reconcileDeps.webhookUrl,
  scheduleReconcile: reconcileScheduler.schedule,
};

const app = buildApp({
  createContext: makeCreateContext({
    firestore,
    config,
    verifyIdToken: createAdminVerifier(auth),
    calendar,
  }),
  firestore,
  calendar,
  mcp: {
    resolveAccessToken: combineAccessTokenResolvers([
      createAccessTokenResolver(firestore),
      ...(authorizationServer
        ? [createOauthTokenResolver(firestore, authorizationServer.resource)]
        : []),
    ]),
    registrars: [registerReadTools, registerWriteTools],
  },
  oauth: {
    server: authorizationServer,
    loadClientMetadata: createClientMetadataLoader(fetchClientDocument),
    now: Date.now,
  },
  verifyOidc: createOidcVerifier(`${publicBaseUrl}/tasks/reconcile`),
});

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(
    `vega server listening on :${info.port} (db=${config.dbName || "(default)"}, env=${config.nodeEnv})`,
  );
});
