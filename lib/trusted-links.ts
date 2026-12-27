const FACEBOOK_HOSTS = new Set([
  "facebook.com",
  "www.facebook.com",
  "m.facebook.com",
  "web.facebook.com",
  "fb.com",
  "www.fb.com",
]);

/**
 * The link we label « Voir la page Facebook » on a listing. An owner types it,
 * every visitor and staff member may click it, so it must really go to
 * Facebook. Returns the address to use, or null.
 */
export function trustedFacebookUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) return null;
  const withProtocol = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withProtocol);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    return null;
  }
  return FACEBOOK_HOSTS.has(url.hostname.toLowerCase()) ? url.toString() : null;
}
