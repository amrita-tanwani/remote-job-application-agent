import "server-only"

/** Turn a backend error body ({code, message, detail}) into one message. */
export async function backendMessage(res: Response, fallback: string) {
  try {
    const body = await res.json()
    const detail = body?.detail
    if (typeof body?.message === "string" && body.message) return body.message as string
    if (typeof detail === "string") return detail
    if (Array.isArray(detail) && detail[0]?.msg) return String(detail[0].msg)
  } catch {
    // not JSON
  }
  return fallback
}
