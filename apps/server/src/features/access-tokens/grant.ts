import type { AccessTokenScope } from "@vega/shared";

/** What a valid personal access token or OAuth access token entitles its bearer to. */
export type AccessTokenGrant = {
  uid: string;
  tokenId: string;
  scope: AccessTokenScope;
  timeZone: string;
};

export type AccessTokenResolver = (token: string) => Promise<AccessTokenGrant | null>;

/** Each resolver answers only for its own token prefix, so the first grant is the only one. */
export function combineAccessTokenResolvers(
  resolvers: readonly AccessTokenResolver[],
): AccessTokenResolver {
  return async (token) => {
    for (const resolveToken of resolvers) {
      const grant = await resolveToken(token);
      if (grant) return grant;
    }
    return null;
  };
}
