/*
 * Where Relay lives. The extension talks only to this address (its
 * /api/ext relay); it never calls the backend directly.
 */

export const PRODUCTION_APP_URL = "https://relay-remote.vercel.app"

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"])

/** True for a Relay running on this computer (development). */
export function isLocalAppUrl(value) {
  try {
    return LOCAL_HOSTS.has(new URL(value).hostname)
  } catch {
    return false
  }
}

/**
 * The origin of a Relay address, or null if it can't be used. Anything
 * but a local development address must be https: the extension's token
 * is sent with every request.
 */
export function normalizeAppUrl(value) {
  let url
  try {
    url = new URL(String(value || "").trim())
  } catch {
    return null
  }
  if (url.protocol === "https:") return url.origin
  if (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname)) return url.origin
  return null
}
