export const DEFAULT_ALLOWED_ORIGINS = [
  "http://localhost",
  "http://127.0.0.1",
  "https://localhost",
];

/**
 * Checks whether a tab page origin is allowed for remote LLM planning.
 * - Rejects non-HTTP(S) schemes (chrome://, chrome-extension://, file://, about:).
 * - Entry "*" (or allowAllSites=true) permits any http:/https: website origin.
 * - Entries without a port (e.g. "http://localhost") match any port on that scheme+host.
 */
export function isOriginAllowed(
  pageOrigin: string,
  allowlist: string[] = DEFAULT_ALLOWED_ORIGINS,
  allowAllSites = false
): boolean {
  let target: URL;
  try {
    target = new URL(pageOrigin);
  } catch {
    return false;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return false;
  if (allowAllSites) return true;

  for (const rawEntry of allowlist) {
    const entry = rawEntry.trim();
    if (!entry) continue;
    if (entry === "*") return true;
    try {
      const rule = new URL(entry);
      if (rule.protocol !== target.protocol) continue;
      if (rule.hostname !== target.hostname) continue;
      if (rule.port && rule.port !== target.port) continue;
      return true;
    } catch {
      continue;
    }
  }
  return false;
}
