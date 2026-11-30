/** Hands the browser back to the app that asked for access. */
export function leaveForUrl(url: string): void {
  const { protocol } = new URL(url);
  if (protocol !== "https:" && protocol !== "http:") throw new Error("unexpected redirect scheme");
  window.location.assign(url);
}
