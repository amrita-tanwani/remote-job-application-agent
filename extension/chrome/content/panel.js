/*
 * Relay panel in the job tab (top frame only). It's the only way to start
 * filling and to tell Relay the application was sent. It never presses the
 * site's Submit button.
 */
;(() => {
  if (window.__relayPanel) {
    window.__relayPanel.show()
    return
  }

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

  const CSS = `
    :host { all: initial; }
    .card {
      position: fixed; right: 18px; bottom: 18px; z-index: 2147483647;
      width: 320px; max-height: 70vh; overflow: auto; box-sizing: border-box;
      font: 13px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      color: #18181b; background: #fff; border: 1px solid #e4e4e7; border-radius: 10px;
      box-shadow: 0 10px 30px rgba(0,0,0,.16); padding: 14px;
    }
    .pill {
      position: fixed; right: 18px; bottom: 18px; z-index: 2147483647;
      font: 600 12px system-ui, sans-serif; color: #fff; background: #18181b;
      border: 0; border-radius: 999px; padding: 8px 14px; cursor: pointer;
      box-shadow: 0 6px 18px rgba(0,0,0,.2);
    }
    .top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .brand { font-weight: 600; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; color: #4f46e5; }
    .min { border: 0; background: none; cursor: pointer; font-size: 16px; color: #71717a; padding: 0 4px; }
    .job { margin: 6px 0 10px; font-weight: 600; font-size: 14px; }
    .company { font-weight: 400; color: #52525b; }
    .note { color: #52525b; margin: 0 0 10px; }
    .status { margin: 10px 0 0; padding: 10px; border-radius: 8px; background: #f4f4f5; }
    .status.error { background: #fef2f2; color: #991b1b; }
    .status.ok { background: #f0fdf4; color: #166534; }
    .status ul { margin: 6px 0 0; padding-left: 18px; }
    .status .section { margin-top: 8px; font-weight: 600; }
    .status .section.check { color: #b45309; }
    .status .section.needs { color: #b91c1c; }
    .status li .why { color: #71717a; font-weight: 400; }
    .legend { margin-top: 8px; font-size: 11px; color: #71717a; }
    .row { display: flex; gap: 8px; margin-top: 10px; }
    button.act {
      flex: 1; font: 600 13px system-ui, sans-serif; border-radius: 7px; padding: 8px 10px;
      cursor: pointer; border: 1px solid #d4d4d8; background: #fff; color: #18181b;
    }
    button.primary { background: #18181b; border-color: #18181b; color: #fff; }
    button.act:disabled { opacity: .55; cursor: default; }
  `

  const host = document.createElement("div")
  host.setAttribute("data-relay-panel", "")
  const shadow = host.attachShadow({ mode: "closed" })
  const style = document.createElement("style")
  style.textContent = CSS
  shadow.appendChild(style)

  const el = (tag, props = {}, children = []) => {
    const node = document.createElement(tag)
    Object.entries(props).forEach(([key, value]) => {
      if (key === "class") node.className = value
      else if (key === "text") node.textContent = value
      else node.setAttribute(key, value)
    })
    children.forEach((child) => child && node.appendChild(child))
    return node
  }

  // Only real clicks by the user count, not clicks scripted by the page.
  const onClick = (button, handler) =>
    button.addEventListener("click", (event) => {
      if (!event.isTrusted) return
      handler()
    })

  const card = el("div", { class: "card", role: "dialog", "aria-label": "Relay autofill" })
  const pill = el("button", { class: "pill", text: "Relay" })
  pill.style.display = "none"
  shadow.append(card, pill)

  const minimize = el("button", { class: "min", text: "–", title: "Minimize" })
  const jobLine = el("div", { class: "job" })
  const note = el("p", {
    class: "note",
    text: "Fills this form with the answers you approved and your resume. You check it and press the site's Submit button.",
  })
  const status = el("div", { class: "status" })
  status.style.display = "none"
  const fillButton = el("button", { class: "act primary", text: "Fill application" })
  const submittedButton = el("button", { class: "act", text: "I've submitted it" })
  const stopButton = el("button", { class: "act", text: "Stop" })
  const actions = el("div", { class: "row" }, [fillButton])
  const after = el("div", { class: "row" }, [submittedButton, stopButton])

  card.append(
    el("div", { class: "top" }, [el("span", { class: "brand", text: "Relay autofill" }), minimize]),
    jobLine,
    note,
    actions,
    after,
    status,
  )

  // items: strings, or { label, note } shown as "label - note".
  function listOf(items) {
    return el(
      "ul",
      {},
      items.map((item) =>
        typeof item === "string"
          ? el("li", { text: item })
          : el("li", {}, [document.createTextNode(item.label), el("span", { class: "why", text: item.note ? ` - ${item.note}` : "" })]),
      ),
    )
  }

  function setStatus(kind, title, items, sections) {
    status.className = `status${kind ? ` ${kind}` : ""}`
    status.replaceChildren(el("div", { text: title }))
    if (items && items.length) status.appendChild(listOf(items))
    for (const section of sections || []) {
      if (!section.items.length) continue
      status.appendChild(el("div", { class: `section ${section.cls}`, text: section.heading }))
      status.appendChild(listOf(section.items.slice(0, 12)))
      if (section.items.length > 12) status.appendChild(el("div", { class: "legend", text: `…and ${section.items.length - 12} more` }))
    }
    status.style.display = ""
  }

  // How saving the user's own answers went (see background.js learnFromTab).
  function learnedText(result) {
    if (!result) return ""
    if (result.saved) return ` Saved ${result.saved} of your answer${result.saved === 1 ? "" : "s"} for next time.`
    if (result.queued) return ` Couldn't save your answers yet (${result.error}). Relay will try again on the next fill.`
    if (result.error) return ` Couldn't save your answers: ${result.error}`
    return ""
  }

  function finish(message, kind = "ok") {
    actions.remove()
    after.remove()
    note.remove()
    setStatus(kind, message)
    setTimeout(() => host.remove(), 8000)
  }

  function show() {
    card.style.display = ""
    pill.style.display = "none"
    if (!host.isConnected) document.documentElement.appendChild(host)
  }

  onClick(minimize, () => {
    card.style.display = "none"
    pill.style.display = ""
  })
  onClick(pill, show)

  const RESUME_TEXT = {
    attached: "Resume attached.",
    already_attached: "A resume was already attached; left as is.",
    wrong_type: "The resume upload doesn't accept your file type. Attach it yourself.",
    failed: "Couldn't attach the resume. Attach it yourself.",
    unavailable: "Your resume file isn't available in Relay. Attach it yourself.",
    no_match: "Couldn't tell which upload is for the resume. Attach it yourself.",
  }

  onClick(fillButton, async () => {
    fillButton.disabled = true
    fillButton.textContent = "Filling…"
    const response = await send({ type: "panel-fill" })
    fillButton.disabled = false
    fillButton.textContent = "Fill again"

    if (response.unbound) return finish("This tab is no longer linked to a Relay application.", "error")
    if (!response.ok) return setStatus("error", response.error)

    const s = response.summary
    if (!s.forms) {
      if (s.applyEmail && s.applyEmail.emails.length) {
        return setStatus(
          "",
          `This job takes applications by email (${s.applyEmail.emails[0].email}). Open the application in Relay and use "Apply by email" to send it from your mailbox.`,
        )
      }
      return setStatus(
        "",
        "No application form found on this page yet. If there's an Apply button, press it, then Fill again.",
      )
    }
    const lines = [`Filled ${s.filled.length} field${s.filled.length === 1 ? "" : "s"}.`]
    if (RESUME_TEXT[s.resume]) lines.push(RESUME_TEXT[s.resume])
    if (s.aiError) lines.push(s.aiError)
    const title = lines.join(" ")
    const sections = [
      { heading: "Check these (orange outline):", cls: "check", items: s.check || [] },
      { heading: "Needs you (red outline):", cls: "needs", items: s.needsYou || [] },
    ]
    const learnNote = s.needsYou.length
      ? "Answer these yourself. When you submit, Relay remembers your answers for next time."
      : ""
    if ((s.check || []).length || s.needsYou.length) {
      setStatus("", title, null, sections)
      if (learnNote) status.appendChild(el("div", { class: "legend", text: learnNote }))
    } else {
      setStatus("ok", `${title} Check everything, then press the site's Submit button.`)
    }
  })

  let confirming = false
  onClick(submittedButton, async () => {
    if (!confirming) {
      confirming = true
      submittedButton.textContent = "Yes, it's sent"
      setStatus("", "Did you press the site's Submit button and see a confirmation? Press again to mark it submitted in Relay.")
      setTimeout(() => {
        confirming = false
        submittedButton.textContent = "I've submitted it"
      }, 10000)
      return
    }
    submittedButton.disabled = true
    const response = await send({ type: "panel-submitted" })
    if (response.unbound) return finish("This tab is no longer linked to a Relay application.", "error")
    if (!response.ok) {
      submittedButton.disabled = false
      return setStatus("error", response.error)
    }
    finish(`Marked as submitted in Relay.${learnedText(response.learned)} Good luck!`)
  })

  onClick(stopButton, async () => {
    await send({ type: "panel-stop" })
    finish("Stopped. Nothing more will be filled in this tab.", "")
  })

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.type === "relay-learned") {
      const text = learnedText(message).trim()
      if (text) status.appendChild(el("div", { class: "legend", text }))
    }
    if (message && message.type === "relay-unbound") host.remove()
  })

  window.__relayPanel = { show }

  send({ type: "panel-state" }).then((state) => {
    if (!state.ok || state.unbound) return
    jobLine.replaceChildren(
      document.createTextNode(state.jobTitle || "Job application"),
      el("span", { class: "company", text: state.company ? ` · ${state.company}` : "" }),
    )
    show()
  })
})()
