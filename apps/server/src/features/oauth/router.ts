import {
  oauthApproveInputSchema,
  oauthRequestInputSchema,
  oauthRevokeConnectionInputSchema,
} from "@vega/shared";
import type { ServerConfig } from "../../core/config";
import { AppError, runWithTrpcErrors } from "../../core/errors";
import { protectedProcedure, router } from "../../trpc/trpc";
import { buildAuthorizationServer } from "./authorization-server";
import { listConnections, revokeConnection } from "./connection-store";
import {
  approveAuthorizationRequest,
  denyAuthorizationRequest,
  readConsentRequest,
} from "./request-store";

function requireIssuer(config: ServerConfig): string {
  const server = buildAuthorizationServer(config);
  if (server === null) throw new AppError("NOT_FOUND", "oauth is not configured");
  return server.issuer;
}

/** Firebase-authenticated only: an OAuth token can never approve, list or revoke a connection. */
export const oauthRouter = router({
  getRequest: protectedProcedure
    .input(oauthRequestInputSchema)
    .query(({ ctx, input }) =>
      runWithTrpcErrors(() => readConsentRequest(ctx.firestore, input.id, Date.now())),
    ),
  approve: protectedProcedure
    .input(oauthApproveInputSchema)
    .mutation(({ ctx, input }) =>
      runWithTrpcErrors(async () =>
        approveAuthorizationRequest(
          ctx.firestore,
          ctx.uid,
          input,
          requireIssuer(ctx.config),
          Date.now(),
        ),
      ),
    ),
  deny: protectedProcedure
    .input(oauthRequestInputSchema)
    .mutation(({ ctx, input }) =>
      runWithTrpcErrors(async () =>
        denyAuthorizationRequest(ctx.firestore, input.id, requireIssuer(ctx.config), Date.now()),
      ),
    ),
  listConnections: protectedProcedure.query(({ ctx }) => listConnections(ctx.firestore, ctx.uid)),
  revokeConnection: protectedProcedure
    .input(oauthRevokeConnectionInputSchema)
    .mutation(async ({ ctx, input }) => {
      await runWithTrpcErrors(() =>
        revokeConnection(ctx.firestore, ctx.uid, input.id, new Date().toISOString()),
      );
      return { ok: true as const };
    }),
});
