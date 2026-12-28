const ALLOWED_EXACT_HOSTS = new Set([
  "commons.wikimedia.org",
  "upload.wikimedia.org",
  "api.openverse.org",
  "freesound.org",
  "cdn.freesound.org",
  "archive.org",
  "blog.okfn.org",
]);

/**
 * Validates that a URL uses HTTPS (without embedded credentials) and points to one
 * of the allowed music source domains.
 */
export function isAllowedAudioProxyUrl(rawUrl: string): URL | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password) return null;

  const host = parsed.hostname.toLowerCase();
  if (ALLOWED_EXACT_HOSTS.has(host)) return parsed;
  if (host.endsWith(".archive.org") && host.length > ".archive.org".length) {
    return parsed;
  }
  if (host.endsWith(".freesound.org") && host.length > ".freesound.org".length) {
    return parsed;
  }
  return null;
}
