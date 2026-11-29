import { createHmac, randomBytes } from "node:crypto";

export const OAUTH_ACCESS_PREFIX = "vega_oat_";
const OAUTH_REFRESH_PREFIX = "vega_ort_";
const AUTHORIZATION_CODE_PREFIX = "vega_oac_";

type TokenPrefix = typeof OAUTH_ACCESS_PREFIX | typeof OAUTH_REFRESH_PREFIX;

export type TokenPair = { accessToken: string; refreshToken: string };

function generateSecret(): string {
  return randomBytes(32).toString("base64url");
}

export function generateAuthorizationCode(): string {
  return AUTHORIZATION_CODE_PREFIX + generateSecret();
}

export function generateRequestId(): string {
  return generateSecret();
}

export function generateConnectionId(): string {
  return `oac_${randomBytes(12).toString("base64url")}`;
}

export function generateRotationSeed(): string {
  return generateSecret();
}

export function generateTokenPair(): TokenPair {
  return {
    accessToken: OAUTH_ACCESS_PREFIX + generateSecret(),
    refreshToken: OAUTH_REFRESH_PREFIX + generateSecret(),
  };
}

function deriveSuccessor(prefix: TokenPrefix, retiredToken: string, seed: string): string {
  return prefix + createHmac("sha256", seed).update(`${prefix}${retiredToken}`).digest("base64url");
}

/**
 * The pair that replaces a refresh token is a function of that token and a stored seed, so a
 * retry inside the grace window gets the same pair back without a plaintext token ever being
 * stored. Neither half is enough alone: the database holds the seed, the client holds the token.
 */
export function deriveSuccessorPair(retiredRefreshToken: string, seed: string): TokenPair {
  return {
    accessToken: deriveSuccessor(OAUTH_ACCESS_PREFIX, retiredRefreshToken, seed),
    refreshToken: deriveSuccessor(OAUTH_REFRESH_PREFIX, retiredRefreshToken, seed),
  };
}
