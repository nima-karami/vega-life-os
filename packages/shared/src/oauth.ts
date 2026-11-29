import { z } from "zod";
import { type AccessTokenScope, accessTokenScopeSchema } from "./access-token";

export const OAUTH_CONNECTION_LIMIT = 10;

/** Both ids become Firestore document ids, so neither may carry a path separator. */
const documentIdSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

export const oauthRequestInputSchema = z.object({ id: documentIdSchema }).strict();

export const oauthApproveInputSchema = z
  .object({
    id: documentIdSchema,
    scope: accessTokenScopeSchema,
    timeZone: z.string().min(1).max(64),
  })
  .strict();
export type OauthApproveInput = z.infer<typeof oauthApproveInputSchema>;

export const oauthRevokeConnectionInputSchema = z.object({ id: documentIdSchema }).strict();

/** What the consent page shows about a pending authorization request. */
export type OauthConsentRequest = {
  clientName: string;
  clientHost: string;
  redirectHost: string;
  requestedScope: AccessTokenScope;
};

/** Where the browser goes once the owner has approved or denied. */
export type OauthConsentOutcome = { redirectUrl: string };

/** A connected app as the owner sees it: never a token or its hash. */
export type OauthConnectionRow = {
  id: string;
  clientName: string;
  clientHost: string;
  scope: AccessTokenScope;
  createdAt: string;
  lastUsedAt: string | null;
};
