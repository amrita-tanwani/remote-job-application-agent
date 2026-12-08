/*
 * Runs on Relay's own pages only (the address set in the popup). Lets the
 * app see whether the extension is installed and connected, and ask it to
 * open the application the user just armed.
 */
;(() => {
  if (window.__relayBridge) {
    window.__relayBridge.announce()
    return
  }

  const APP = "relay-app"
  const EXT = "relay-extension"

  const reply = (data) => window.postMessage({ source: EXT, ...data }, window.location.origin)

  const send = (message) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(message, (response) => {
          if (chrome.runtime.lastError || !response) {
            resolve({ ok: false, error: "The extension was updated. Reload this page." })
          } else resolve(response)
        })
      } catch {
        resolve({ ok: false, error: "The extension was updated. Reload this page." })
      }
    })

  async function announce() {
    const status = await send({ type: "bridge-status" })
    if (status.ok) reply({ type: "status", paired: status.paired, email: status.email, version: status.version })
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return
    const data = event.data
    if (!data || typeof data !== "object" || data.source !== APP) return

    if (data.type === "ping") {
      announce()
    } else if (data.type === "open-job") {
      const result = await send({ type: "bridge-open-job", sessionId: data.sessionId })
      reply({
        type: "result",
        requestId: String(data.requestId || ""),
        ok: Boolean(result.ok),
        error: result.ok ? undefined : result.error,
        host: result.host || null,
      })
    }
  })

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "status-changed") announce()
  })

  window.__relayBridge = { announce }
  announce()
})()
