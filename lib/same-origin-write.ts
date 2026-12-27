/**
 * A browser signed in on our site sends its session cookie with any request,
 * including one started by another website. Browsers always name the page that
 * started a write in the Origin header, so a write whose Origin is not one of
 * our own sites is refused before it reaches a route.
 *
 * Left alone: requests with no Origin (the mobile app, PawaPay, Clerk, crons),
 * and requests carrying a Bearer token, which a foreign page cannot obtain.
 */
const OUR_HOSTS = new Set([
  "www.roogobf.com",
  "roogobf.com",
  "roogomebo.com",
  "www.roogomebo.com",
]);

const UNSAFE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export function isForgedBrowserWrite(request: {
  method: string;
  /** The Origin header, or null when absent. */
  origin: string | null;
  /** The host this request was sent to, without port. */
  host: string;
  hasBearer: boolean;
}): boolean {
  if (!UNSAFE_METHODS.has(request.method.toUpperCase())) return false;
  if (request.origin === null || request.origin === "") return false;
  if (request.hasBearer) return false;
  let originHost: string;
  try {
    originHost = new URL(request.origin).hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return true;
  }
  if (!originHost) return true;
  return originHost !== request.host.toLowerCase() && !OUR_HOSTS.has(originHost);
}
