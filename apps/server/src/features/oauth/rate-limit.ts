const TRACKED_KEY_LIMIT = 10_000;

export type RateLimit = { limit: number; windowMs: number };

/** Seconds until the caller may retry, or null when the call is allowed. */
export type RateLimiter = (key: string) => number | null;

/** Fixed window, per instance: a brake on abuse, not a precise quota. */
export function createRateLimiter(
  { limit, windowMs }: RateLimit,
  now: () => number = Date.now,
): RateLimiter {
  const windows = new Map<string, { startedAtMs: number; count: number }>();

  return (key) => {
    const nowMs = now();
    const current = windows.get(key);
    if (!current || nowMs - current.startedAtMs >= windowMs) {
      if (windows.size >= TRACKED_KEY_LIMIT) windows.clear();
      windows.set(key, { startedAtMs: nowMs, count: 1 });
      return null;
    }
    current.count += 1;
    if (current.count <= limit) return null;
    return Math.ceil((current.startedAtMs + windowMs - nowMs) / 1000);
  };
}

/** Cloud Run's front end appends the caller's address, so only the last entry is trusted. */
export function readClientAddress(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",").at(-1)?.trim() || "direct";
}
