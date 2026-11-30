import { createHash, timingSafeEqual } from "node:crypto";

const CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;

export function isCodeChallenge(value: string): boolean {
  return CHALLENGE_PATTERN.test(value);
}

export function isPkceVerifierValid(verifier: string, challenge: string): boolean {
  if (!VERIFIER_PATTERN.test(verifier) || !isCodeChallenge(challenge)) return false;
  const computed = createHash("sha256").update(verifier).digest();
  const expected = Buffer.from(challenge, "base64url");
  return expected.length === computed.length && timingSafeEqual(computed, expected);
}
