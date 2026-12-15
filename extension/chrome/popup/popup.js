const $ = (id) => document.getElementById(id)

const send = (message) =>
  new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      resolve(response || { ok: false, error: chrome.runtime.lastError?.message || "No answer from the extension." })
    })
  })

function showError(message) {
  $("error").textContent = message || ""
  $("error").hidden = !message
}

function view(name) {
  for (const id of ["loading", "connect", "connected"]) $(id).hidden = id !== name
}

function minutesLeft(iso) {
  const end = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}Z`).getTime()
  return Math.max(0, Math.round((end - Date.now()) / 60000))
}

async function render() {
  const state = await send({ type: "popup-state" })
  if (!state.ok) {
    view("connect")
    return showError(state.error)
  }

  if (!state.paired) {
    $("app-url").value = state.appUrl || "https://relay-remote.vercel.app"
    view("connect")
    return
  }

  $("email").textContent = state.email || ""
  view("connected")
  if (state.error) showError(state.error)

  const session = state.session
  $("job").hidden = !session
  $("no-job").hidden = Boolean(session) || Boolean(state.error)
  if (!session) return

  $("job-title").textContent = `${session.job_title}${session.company ? ` · ${session.company}` : ""}`
  const left = minutesLeft(session.expires_at)
  $("job-expiry").textContent = `Ready for ${left} more minute${left === 1 ? "" : "s"}.`

  const button = $("job-button")
  if (state.boundTabId != null) {
    button.textContent = "Go to the job tab"
    button.onclick = async () => {
      const result = await send({ type: "popup-show-tab" })
      if (!result.ok) return showError(result.error)
      window.close()
    }
  } else {
    button.textContent = "Open the job page"
    button.onclick = async () => {
      button.disabled = true
      const result = await send({ type: "popup-open-job" })
      button.disabled = false
      if (!result.ok) return showError(result.error)
      window.close()
    }
  }
}

$("pair-form").addEventListener("submit", async (event) => {
  event.preventDefault()
  showError("")
  const button = $("pair-button")
  button.disabled = true
  button.textContent = "Connecting…"
  const result = await send({ type: "popup-pair", appUrl: $("app-url").value, code: $("code").value })
  button.disabled = false
  button.textContent = "Connect"
  if (!result.ok) return showError(result.error)
  $("code").value = ""
  render()
})

$("disconnect").addEventListener("click", async () => {
  showError("")
  await send({ type: "popup-disconnect" })
  render()
})

render()
