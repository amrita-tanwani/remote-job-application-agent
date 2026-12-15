/*
 * Relay Autofill service worker.
 *
 * - Pairs with Relay using a one-time code and keeps the extension token.
 * - Opens the job the user armed in Relay ("Open and fill") in a new tab
 *   and binds that one tab to that one application. The link comes from
 *   the backend, never from a web page.
 * - Fills only the bound tab, only when the user presses "Fill
 *   application". Never presses Submit.
 */

import "./lib/fill.js"
import { PRODUCTION_APP_URL, isLocalAppUrl, normalizeAppUrl } from "./lib/config.js"

export { normalizeAppUrl }

const VERSION = chrome.runtime.getManifest().version
const DEFAULT_APP_URL = PRODUCTION_APP_URL
// Bumped when the default address changes; see moveToProduction().
const ADDRESS_VERSION = "production-1"
const BRIDGE_ID = "relay-bridge"

// Navigations that mean the user went somewhere else on purpose.
const LEAVING_TRANSITIONS = new Set(["typed", "auto_bookmark", "generated", "keyword", "keyword_generated", "start_page"])

class RelayError extends Error {
  constructor(message, code, status) {
    super(message)
    this.code = code
    this.status = status
  }
}

// ------------------------------------------------------------------ storage

async function getConfig() {
  const { appUrl, token, email } = await chrome.storage.local.get(["appUrl", "token", "email"])
  return { appUrl: appUrl || DEFAULT_APP_URL, token: token || null, email: email || null }
}

async function getBound() {
  const { bound } = await chrome.storage.session.get("bound")
  return bound || null
}

async function setBound(bound) {
  if (bound) await chrome.storage.session.set({ bound })
  else await chrome.storage.session.remove("bound")
}

function originOf(value) {
  try {
    return new URL(value).origin
  } catch {
    return null
  }
}

function hostOf(value) {
  try {
    return new URL(value).host
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------- API

async function api(path, { method = "GET", body, raw = false, auth = true } = {}) {
  const { appUrl, token } = await getConfig()
  if (auth && !token) throw new RelayError("Not connected. Open the extension and connect it to Relay.", "not_paired")

  const headers = { Accept: "application/json" }
  if (auth) headers.Authorization = `Bearer ${token}`
  if (body !== undefined) headers["Content-Type"] = "application/json"

  let response
  try {
    response = await fetch(`${appUrl}/api/ext/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
    })
  } catch {
    throw new RelayError(`Can't reach Relay at ${appUrl}. Check your internet connection and try again.`, "offline")
  }

  if (response.status === 401 && auth) {
    await chrome.storage.local.remove(["token", "email"])
    await setBound(null)
    throw new RelayError("This browser was disconnected from Relay. Connect it again with a new code.", "not_paired")
  }
  if (!response.ok) {
    const data = await response.json().catch(() => null)
    const message =
      (data && (typeof data.detail === "string" ? data.detail : data.message)) ||
      (response.status === 429 ? "Too many tries. Wait a minute." : `Relay returned an error (${response.status}).`)
    throw new RelayError(message, response.status === 404 ? "ended" : "error", response.status)
  }
  return raw ? response : response.json()
}

// ------------------------------------------------------ bridge on Relay pages

async function registerBridge() {
  const { appUrl } = await getConfig()
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [BRIDGE_ID] })
  if (existing.length) await chrome.scripting.unregisterContentScripts({ ids: [BRIDGE_ID] })
  await chrome.scripting.registerContentScripts([
    {
      id: BRIDGE_ID,
      matches: [`${appUrl}/*`],
      js: ["content/bridge.js"],
      runAt: "document_idle",
      allFrames: false,
      persistAcrossSessions: true,
    },
  ])

  // Relay tabs that are already open get it too, without a reload.
  const tabs = await chrome.tabs.query({ url: `${appUrl}/*` })
  for (const tab of tabs) {
    chrome.scripting
      .executeScript({ target: { tabId: tab.id }, files: ["content/bridge.js"] })
      .catch(() => undefined)
  }
}

async function announceStatus() {
  const { appUrl } = await getConfig()
  const tabs = await chrome.tabs.query({ url: `${appUrl}/*` })
  for (const tab of tabs) chrome.tabs.sendMessage(tab.id, { type: "status-changed" }).catch(() => undefined)
}

/**
 * Extensions paired with a Relay on this computer (localhost) move to the
 * live site once, and ask to be connected again: a local token doesn't
 * work there. Someone who enters a local address afterwards keeps it.
 */
async function moveToProduction() {
  const { appUrl, addressVersion } = await chrome.storage.local.get(["appUrl", "addressVersion"])
  if (addressVersion === ADDRESS_VERSION) return
  if (appUrl && isLocalAppUrl(appUrl)) {
    await chrome.storage.local.remove(["appUrl", "token", "email"])
    await setBound(null)
  }
  await chrome.storage.local.set({ addressVersion: ADDRESS_VERSION })
}

chrome.runtime.onInstalled.addListener(() =>
  moveToProduction()
    .then(registerBridge)
    .catch(console.error),
)
chrome.runtime.onStartup.addListener(() => registerBridge().catch(console.error))

// ------------------------------------------------------------------ pairing

async function pair(appUrlInput, code) {
  const appUrl = normalizeAppUrl(appUrlInput)
  if (!appUrl) throw new RelayError(`Enter Relay's address (https://), like ${PRODUCTION_APP_URL}.`)
  const cleanCode = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "")
  if (cleanCode.length !== 8) throw new RelayError("The code has 8 characters, like ABCD-2345.")

  await chrome.storage.local.set({ appUrl })
  await chrome.storage.local.remove(["token", "email"])
  await setBound(null)

  const label = `${navigator.userAgent.includes("Edg/") ? "Edge" : "Chrome"} on ${navigator.platform || "this computer"}`
  const result = await api("pair", { method: "POST", body: { code: cleanCode, label }, auth: false })
  await chrome.storage.local.set({ token: result.token, email: result.email })

  await registerBridge()
  await announceStatus()
  return { email: result.email, appUrl }
}

async function disconnect() {
  await api("disconnect", { method: "POST" }).catch(() => undefined)
  const bound = await getBound()
  if (bound) await hidePanel(bound.tabId)
  await chrome.storage.local.remove(["token", "email"])
  await setBound(null)
  await announceStatus()
}

// ------------------------------------------------------------- the job tab

function isWebUrl(value) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol)
  } catch {
    return false
  }
}

/** Open the application armed in Relay and bind the new tab to it. */
async function openArmedJob(expectedSessionId, fromTab) {
  const { session } = await api("session")
  if (!session) {
    throw new RelayError("Nothing is waiting to be filled. In Relay, open an approved application and press Open and fill.")
  }
  if (expectedSessionId && session.session_id !== expectedSessionId) {
    throw new RelayError("Another application was started meanwhile. Press Open and fill again.")
  }
  if (!isWebUrl(session.apply_url)) throw new RelayError("This job has no valid application link.")

  const previous = await getBound()
  if (previous) await hidePanel(previous.tabId)

  const tab = await chrome.tabs.create({
    url: session.apply_url,
    active: true,
    ...(fromTab ? { openerTabId: fromTab.id, index: fromTab.index + 1, windowId: fromTab.windowId } : {}),
  })

  await setBound({
    tabId: tab.id,
    sessionId: session.session_id,
    applicationId: session.application_id,
    jobTitle: session.job_title,
    company: session.company,
    expiresAt: session.expires_at,
    // The tab's own first navigation isn't the user leaving.
    fresh: true,
  })

  // Fast pages can finish loading before the binding is saved.
  const current = await chrome.tabs.get(tab.id).catch(() => null)
  if (current && current.status === "complete") await showPanel(tab.id)

  return { host: hostOf(session.apply_url) }
}

async function showPanel(tabId) {
  await chrome.scripting
    .executeScript({ target: { tabId, frameIds: [0] }, files: ["content/panel.js"] })
    .catch(() => undefined) // e.g. the Chrome Web Store or an error page
}

async function hidePanel(tabId) {
  await chrome.tabs.sendMessage(tabId, { type: "relay-unbound" }, { frameId: 0 }).catch(() => undefined)
}

chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (info.status !== "complete") return
  const bound = await getBound()
  if (bound && bound.tabId === tabId) await showPanel(tabId)
})

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const bound = await getBound()
  // The application stays armed in Relay until it expires; the popup can
  // open it again.
  if (bound && bound.tabId === tabId) await setBound(null)
})

// The posting's "Apply" button opened the form in a new tab: follow it.
chrome.webNavigation.onCreatedNavigationTarget.addListener(async (details) => {
  const bound = await getBound()
  if (!bound || details.sourceTabId !== bound.tabId) return
  await hidePanel(bound.tabId)
  await setBound({ ...bound, tabId: details.tabId, fresh: true })
})

// The user typed another address or used a bookmark in the job tab: that
// page isn't the job any more.
chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0) return
  const bound = await getBound()
  if (!bound || bound.tabId !== details.tabId) return
  if (bound.fresh) await setBound({ ...bound, fresh: false })
  else if (LEAVING_TRANSITIONS.has(details.transitionType)) await setBound(null)
})

// ------------------------------------------------------------------ filling

function base64FromBuffer(buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ""
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

function filenameFrom(disposition) {
  const match = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition || "")
  return match ? decodeURIComponent(match[1]) : null
}

async function fillBoundTab(bound, pageUrl) {
  await flushLearnQueue().catch(() => undefined)
  const kit = await api(`sessions/${bound.sessionId}/kit`)
  // Whether the user lets Relay keep answers to personal questions.
  await chrome.storage.session.set({ personalAnswers: Boolean(kit.personal_answers) })

  let resume = null
  if (kit.resume && kit.resume.available) {
    const response = await api(`sessions/${bound.sessionId}/resume`, { raw: true })
    const buffer = await response.arrayBuffer()
    resume = {
      name: filenameFrom(response.headers.get("content-disposition")) || "Resume.pdf",
      type: (response.headers.get("content-type") || "application/pdf").split(";")[0],
      base64: base64FromBuffer(buffer),
    }
  }

  // 1. Find the questions in every frame (forms are often in an iframe).
  const all = { tabId: bound.tabId, allFrames: true }
  await chrome.scripting.executeScript({ target: all, files: ["lib/fill.js"] })
  const scans = await chrome.scripting.executeScript({
    target: all,
    // Custom dropdowns are opened briefly to read their options.
    func: async () => {
      const found = globalThis.RelayFill.scan(document)
      if (found.form) await globalThis.RelayFill.loadChoices(document, found.fields)
      return found
    },
  })
  const forms = scans.filter((frame) => frame.result && frame.result.form)

  const summary = {
    forms: forms.length,
    filled: [],
    check: [],
    needsYou: [],
    resume: "not_found",
    resumeAvailable: Boolean(resume),
    aiError: null,
    applyEmail: null,
  }

  if (!forms.length) {
    // No form: the posting may ask for applications by email instead.
    const [top] = await chrome.scripting.executeScript({
      target: { tabId: bound.tabId, frameIds: [0] },
      func: () => globalThis.RelayFill.findApplyEmail(document),
    })
    const found = top && top.result
    if (found && found.emails.length) {
      summary.applyEmail = found
      await api(`sessions/${bound.sessionId}/apply-email`, {
        method: "POST",
        body: { emails: found.emails.slice(0, 5), subject: found.subject, page_host: hostOf(pageUrl || "") || null },
      }).catch(() => undefined)
    }
    return summary
  }

  // 2. Answers known without AI, and the questions for the AI.
  const plans = forms.map((frame) => ({ frame, ...globalThis.RelayFill.localPlan(frame.result.fields, kit) }))
  const ask = []
  for (const plan of plans) {
    for (const field of plan.ask) {
      if (ask.length < 80) ask.push(globalThis.RelayFill.forAI(field, `f${plan.frame.frameId}_`))
    }
  }

  const aiAnswers = {}
  if (ask.length) {
    try {
      const reply = await api(`sessions/${bound.sessionId}/answers`, { method: "POST", body: { fields: ask } })
      for (const answer of reply.answers || []) aiAnswers[answer.id] = answer
      summary.aiError = reply.error || null
    } catch (error) {
      if (error.code === "ended" || error.code === "not_paired") throw error
      summary.aiError = error.message || "The AI couldn't answer the questions."
    }
  }

  // 3. Fill each frame.
  const order = ["attached", "already_attached", "wrong_type", "failed", "unavailable", "no_match", "not_needed"]
  for (const plan of plans) {
    const prefix = `f${plan.frame.frameId}_`
    const answers = { ...plan.answers }
    for (const field of plan.ask) {
      const answer = aiAnswers[prefix + field.id]
      if (answer) answers[field.id] = answer
    }
    let result = null
    try {
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: bound.tabId, frameIds: [plan.frame.frameId] },
        func: async (fields, answersArg, resumeArg, personal) => {
          const done = await globalThis.RelayFill.apply(document, fields, answersArg, resumeArg)
          // Learn the answers the user types here, when they press Submit.
          globalThis.RelayFill.watchSubmit(
            document,
            (items) => chrome.runtime.sendMessage({ type: "frame-learn", items }).catch(() => undefined),
            { personal },
          )
          return done
        },
        args: [plan.frame.result.fields, answers, resume, Boolean(kit.personal_answers)],
      })
      result = frame && frame.result
    } catch {
      result = null
    }
    if (!result) continue
    summary.filled.push(...result.filled)
    summary.check.push(...result.check)
    summary.needsYou.push(...result.needsYou)
    if (summary.resume === "not_found" || order.indexOf(result.resume) < order.indexOf(summary.resume)) {
      summary.resume = result.resume
    }
  }

  const seen = new Set()
  summary.needsYou = summary.needsYou.filter((item) => !seen.has(item.label) && seen.add(item.label))
  return summary
}

/** Save the answers the user typed on the form (see RelayFill.captureAnswers). */
// Answers that couldn't be saved (Relay offline, an old app version...) wait
// here and are sent again on the next fill, for up to a day.
const LEARN_QUEUE = "pendingLearn"
const LEARN_MAX_AGE = 24 * 60 * 60 * 1000

async function postLearn(entry) {
  const reply = await api(`sessions/${entry.sessionId}/learn`, {
    method: "POST",
    body: { items: entry.items, page_host: entry.host || null },
  })
  return reply
}

async function queueLearn(entry) {
  const { [LEARN_QUEUE]: queue = [] } = await chrome.storage.local.get(LEARN_QUEUE)
  const kept = queue.filter((e) => Date.now() - e.at < LEARN_MAX_AGE).slice(-19)
  kept.push(entry)
  await chrome.storage.local.set({ [LEARN_QUEUE]: kept })
}

async function flushLearnQueue() {
  const { [LEARN_QUEUE]: queue = [] } = await chrome.storage.local.get(LEARN_QUEUE)
  if (!queue.length) return
  const keep = []
  let tries = 0
  for (const entry of queue) {
    if (Date.now() - entry.at >= LEARN_MAX_AGE) continue
    // A few per fill, so retries never use up the rate limit.
    if (++tries > 3) {
      keep.push(entry)
      continue
    }
    try {
      await postLearn(entry)
    } catch (error) {
      // Rejected for good (bad data, session gone on the server): drop it.
      const permanent = [400, 409, 410, 422].includes(error.status)
      if (!permanent && error.code !== "not_paired") keep.push(entry)
    }
  }
  await chrome.storage.local.set({ [LEARN_QUEUE]: keep })
}

/**
 * Save the answers the user typed (see RelayFill.captureAnswers).
 * Returns { saved } or { saved: 0, error, queued }.
 */
async function learnFromTab(bound, items, pageUrl) {
  if (!Array.isArray(items) || !items.length) return { saved: 0 }
  const { personalAnswers = false } = await chrome.storage.session.get("personalAnswers")
  const clean = items
    .slice(0, 80)
    .filter((item) => item && typeof item.label === "string" && item.label.trim())
    .filter((item) => personalAnswers || !item.personal)
  if (!clean.length) return { saved: 0 }
  const entry = { sessionId: bound.sessionId, items: clean, host: hostOf(pageUrl || "") || null, at: Date.now() }
  try {
    const reply = await postLearn(entry)
    if (reply.learning === false) return { saved: 0, off: true }
    return { saved: reply.saved || 0 }
  } catch (error) {
    if (error.code === "not_paired") return { saved: 0, error: error.message }
    await queueLearn(entry)
    return { saved: 0, queued: clean.length, error: error.message }
  }
}

/** Tell the panel in the tab how saving the user's answers went. */
function reportLearned(tabId, result) {
  chrome.tabs.sendMessage(tabId, { type: "relay-learned", ...result }, { frameId: 0 }).catch(() => undefined)
}

async function captureFromTab(bound, pageUrl) {
  const all = { tabId: bound.tabId, allFrames: true }
  await chrome.scripting.executeScript({ target: all, files: ["lib/fill.js"] })
  const frames = await chrome.scripting.executeScript({
    target: all,
    func: (personal) => {
      try {
        return globalThis.RelayFill.captureAnswers(document, { personal })
      } catch {
        return []
      }
    },
    args: [Boolean((await chrome.storage.session.get("personalAnswers")).personalAnswers)],
  })
  const items = []
  const seen = new Set()
  for (const frame of frames) {
    for (const item of frame.result || []) {
      if (!seen.has(item.label)) {
        seen.add(item.label)
        items.push(item)
      }
    }
  }
  return learnFromTab(bound, items, pageUrl)
}

// ----------------------------------------------------------------- messages

// The popup page (also when opened in a tab). Web pages can't load it: the
// extension has no web-accessible resources.
function fromPopup(sender) {
  return sender.id === chrome.runtime.id && (sender.url || "").startsWith(chrome.runtime.getURL("popup/"))
}

async function fromRelayPage(sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return false
  const { appUrl } = await getConfig()
  return originOf(sender.url) === appUrl
}

async function fromBoundTab(sender) {
  if (sender.id !== chrome.runtime.id || !sender.tab || sender.frameId !== 0) return null
  const bound = await getBound()
  return bound && bound.tabId === sender.tab.id ? bound : null
}

async function handle(message, sender) {
  const type = message && message.type

  // Relay pages (through content/bridge.js)
  if (type === "bridge-status" || type === "bridge-open-job") {
    if (!(await fromRelayPage(sender))) throw new RelayError("Not allowed.")
    const { token, email } = await getConfig()
    if (type === "bridge-status") return { paired: Boolean(token), email, version: VERSION }
    const sessionId = String(message.sessionId || "")
    if (!/^[0-9a-f-]{36}$/.test(sessionId)) throw new RelayError("Not allowed.")
    return openArmedJob(sessionId, sender.tab)
  }

  // Any frame of the bound tab: the user pressed the form's Submit button.
  if (type === "frame-learn") {
    const bound = await getBound()
    if (sender.id !== chrome.runtime.id || !sender.tab || !bound || bound.tabId !== sender.tab.id) return {}
    try {
      const result = await learnFromTab(bound, message.items, sender.tab.url)
      reportLearned(sender.tab.id, result)
      return result
    } catch (error) {
      return { saved: 0, error: error.message }
    }
  }

  // The panel in the bound job tab (content/panel.js)
  if (type && type.startsWith("panel-")) {
    const bound = await fromBoundTab(sender)
    if (!bound) return { unbound: true }
    if (type === "panel-state") return { jobTitle: bound.jobTitle, company: bound.company, expiresAt: bound.expiresAt }
    try {
      if (type === "panel-fill") return { summary: await fillBoundTab(bound, sender.url) }
      if (type === "panel-submitted") {
        // Keep the answers the user typed before the session closes.
        const learned = await captureFromTab(bound, sender.url).catch((error) => ({ saved: 0, error: error.message }))
        const result = await api(`sessions/${bound.sessionId}/submitted`, {
          method: "POST",
          body: { page_host: hostOf(sender.url) },
        })
        await setBound(null)
        return { done: true, status: result.status, learned }
      }
      if (type === "panel-stop") {
        await api(`sessions/${bound.sessionId}/cancel`, { method: "POST" }).catch(() => undefined)
        await setBound(null)
        return { stopped: true }
      }
    } catch (error) {
      if (error.code === "ended" || error.code === "not_paired") await setBound(null)
      throw error
    }
    throw new RelayError("Unknown request.")
  }

  // The toolbar popup
  if (!fromPopup(sender)) throw new RelayError("Not allowed.")
  if (type === "popup-state") {
    const { appUrl, token, email } = await getConfig()
    if (!token) return { paired: false, appUrl }
    let session = null
    let error = null
    try {
      session = (await api("session")).session
    } catch (e) {
      error = e.message
    }
    const stillPaired = Boolean((await getConfig()).token)
    const bound = await getBound()
    return { paired: stillPaired, appUrl, email, session, error, boundTabId: bound ? bound.tabId : null }
  }
  if (type === "popup-pair") return pair(message.appUrl, message.code)
  if (type === "popup-disconnect") return disconnect()
  if (type === "popup-open-job") return openArmedJob(null, null)
  if (type === "popup-show-tab") {
    const bound = await getBound()
    if (!bound) throw new RelayError("The job tab was closed. Open it again.")
    const tab = await chrome.tabs.update(bound.tabId, { active: true })
    await chrome.windows.update(tab.windowId, { focused: true })
    await showPanel(bound.tabId)
    return {}
  }
  throw new RelayError("Unknown request.")
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  handle(message, sender).then(
    (result) => sendResponse({ ok: true, ...(result || {}) }),
    (error) => sendResponse({ ok: false, error: error.message || "Something went wrong.", code: error.code }),
  )
  return true
})
