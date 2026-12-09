const { test } = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const { JSDOM } = require("jsdom")

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "chrome", "lib", "fill.js"), "utf8")

const KIT = {
  candidate: {
    full_name: "Test Candidate",
    first_name: "Test",
    last_name: "Candidate",
    email: "test@example.com",
    phone: "+92 300 1234567",
    location: "Lahore, Pakistan",
    country: "Pakistan",
    linkedin: "https://linkedin.com/in/test",
    github: "https://github.com/test",
    portfolio: null,
    years_experience: 1.5,
    current_title: "Backend Developer",
  },
  cover_note: "Dear Hiring Team, I build Python APIs with FastAPI.",
  answers: [],
}

function load(html) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    runScripts: "outside-only",
    url: "https://boards.example.com/apply",
  })
  dom.window.eval(SOURCE)
  return dom.window
}

const plain = (x) => JSON.parse(JSON.stringify(x))
const value = (window, selector) => window.document.querySelector(selector).value
const byLabel = (fields, text) => fields.find((f) => f.label.includes(text))

/** scan -> local answers + the given AI answers (by label) -> apply */
async function fill(window, aiByLabel = {}, resume = null) {
  const { form, fields } = window.RelayFill.scan(window.document)
  const { answers, ask } = window.RelayFill.localPlan(fields, KIT)
  for (const [label, answer] of Object.entries(aiByLabel)) {
    const field = byLabel(ask, label)
    assert.ok(field, `"${label}" should be asked to the AI; asked: ${ask.map((f) => f.label).join(" | ")}`)
    answers[field.id] = answer
  }
  const result = await window.RelayFill.apply(window.document, fields, answers, resume)
  return { form, fields, ask, result }
}

test("Greenhouse-style form: identity locally, questions to the AI, sensitive ones never", async () => {
  const window = load(`
    <form id="application_form">
      <div class="field"><label for="first_name">First Name *</label><input id="first_name"></div>
      <div class="field"><label for="last_name">Last Name *</label><input id="last_name"></div>
      <div class="field"><label for="email">Email *</label><input id="email"></div>
      <div class="field"><label for="phone">Phone</label><input id="phone"></div>
      <div class="field"><label for="resume">Resume/CV *</label><input type="file" id="resume" accept=".pdf"></div>
      <div class="field"><label for="cover">Cover Letter</label><textarea id="cover"></textarea></div>
      <div class="field"><label for="li">LinkedIn Profile</label><input id="li"></div>
      <div class="field"><label for="salary">What are your salary expectations? *</label><input id="salary"></div>
      <div class="field"><label for="why">Why do you want to work here?</label><textarea id="why"></textarea></div>
      <div class="field"><label for="g">Gender</label>
        <select id="g"><option value="">Please select</option><option>Male</option><option>Female</option></select></div>
      <div class="field"><label for="c">Country *</label>
        <select id="c" required><option value="">Select...</option><option value="PK">Pakistan</option><option value="US">United States</option></select></div>
      <div class="field"><label for="ref">Reference email</label><input id="ref" type="email"></div>
      <div class="field"><label for="pref">Preferred name</label><input id="pref" value="Tess"></div>
      <label><input type="checkbox" id="consent" required> I agree to the privacy policy</label>
      <button type="submit" id="submit">Submit Application</button>
    </form>`)
  let submitted = false
  window.document.getElementById("application_form").addEventListener("submit", () => (submitted = true))

  const { form, ask, result } = await fill(window, {
    "salary expectations": { status: "sure", value: "USD 2,000 per month" },
    "Why do you want": { status: "check", value: "I like the product.", note: "Check the wording." },
  })

  assert.equal(form, true)
  assert.equal(value(window, "#first_name"), "Test")
  assert.equal(value(window, "#last_name"), "Candidate")
  assert.equal(value(window, "#email"), "test@example.com")
  assert.equal(value(window, "#phone"), "+92 300 1234567")
  assert.equal(value(window, "#cover"), KIT.cover_note)
  assert.equal(value(window, "#li"), "https://linkedin.com/in/test")
  assert.equal(value(window, "#c"), "PK")
  assert.equal(value(window, "#salary"), "USD 2,000 per month")
  assert.equal(value(window, "#why"), "I like the product.")

  // Not sent to the AI: answered locally, sensitive, consent, or already filled.
  const asked = ask.map((f) => f.label)
  assert.ok(!asked.some((l) => /Gender|First Name|privacy|Preferred/.test(l)), asked.join(" | "))

  assert.equal(value(window, "#g"), "")
  assert.equal(value(window, "#ref"), "", "someone else's email is not the candidate's")
  assert.equal(value(window, "#pref"), "Tess")
  assert.equal(window.document.getElementById("consent").checked, false)
  assert.equal(submitted, false)

  assert.deepEqual(plain(result.check.map((c) => c.label)), ["Why do you want to work here?"])
  const needs = result.needsYou.map((n) => n.label)
  assert.ok(needs.includes("Resume/CV"), needs.join(" | "))
  assert.ok(needs.includes("I agree to the privacy policy"), needs.join(" | "))
  assert.equal(window.document.getElementById("why").getAttribute("data-relay-filled"), "check")
})

test("Ashby-style form: radio ranges, Yes/No buttons, type-ahead, consent radios", async () => {
  const window = load(`
    <form>
      <div class="field-entry"><label class="question-title" for="name">Full Name<span>*</span></label><input id="name" required></div>
      <div class="field-entry"><label class="question-title" for="em">Email<span>*</span></label><input id="em" type="email" required></div>
      <div class="field-entry"><label class="question-title" for="web">Website</label>
        <p class="description">Portfolio, GitHub, Telegram link, etc.</p><input id="web" placeholder="https://example.com..."></div>
      <div class="field-entry"><label class="question-title" for="loc">Location<span>*</span></label>
        <p class="description">Please specify your current place of residence.</p>
        <input id="loc" role="combobox" aria-autocomplete="list" aria-controls="loc-list" aria-expanded="false">
        <ul id="loc-list" role="listbox"></ul></div>
      <fieldset class="field-entry"><legend class="question-title">How many years of relevant professional experience do you have?<span>*</span></legend>
        <label><input type="radio" name="yrs" value="0"> Less than one year</label>
        <label><input type="radio" name="yrs" value="1"> 1-3 years</label>
        <label><input type="radio" name="yrs" value="3"> 3-5 years</label></fieldset>
      <div class="field-entry"><div class="question-title">Do you have professional experience in Web3 or blockchain?<span>*</span></div>
        <div class="yesno"><button type="button" class="opt">Yes</button><button type="button" class="opt">No</button></div></div>
      <div class="field-entry"><div class="question-title">SMS</div>
        <label><input type="radio" name="sms" value="y"> Yes - I consent to receiving SMS text messages</label>
        <label><input type="radio" name="sms" value="n"> No - I do not consent to receiving SMS text messages</label></div>
      <div class="field-entry"><label class="question-title" for="eeo">Race</label>
        <select id="eeo"><option value="">Select</option><option>Asian</option></select></div>
      <button type="submit">Submit Application</button>
    </form>
    <script>0</script>`)

  // A type-ahead that lists matching places after typing.
  const loc = window.document.getElementById("loc")
  loc.addEventListener("input", () => {
    const list = window.document.getElementById("loc-list")
    list.innerHTML = loc.value ? '<li role="option">Lahore, Punjab, Pakistan</li><li role="option">Lahore, Ontario</li>' : ""
    for (const li of list.children) li.addEventListener("click", () => (loc.value = li.textContent))
  })
  let web3 = null
  window.document.querySelectorAll(".opt").forEach((b) => b.addEventListener("click", () => (web3 = b.textContent)))

  const { ask, result } = await fill(window, {
    "How many years": { status: "sure", choices: ["1-3 years"] },
    "Web3 or blockchain": { status: "check", choices: ["No"], note: "Not in your resume." },
  })

  assert.equal(value(window, "#name"), "Test Candidate")
  assert.equal(value(window, "#web"), "https://github.com/test", "GitHub link for 'Portfolio, GitHub...'")
  assert.equal(value(window, "#loc"), "Lahore, Punjab, Pakistan", "picked from the type-ahead list")
  assert.equal(window.document.querySelector("input[name=yrs][value='1']").checked, true)
  assert.equal(web3, "No")
  assert.ok(!window.document.querySelector("input[name=sms]:checked"), "consent left alone")
  assert.equal(value(window, "#eeo"), "")

  const yrs = byLabel(ask, "How many years")
  assert.deepEqual(plain(yrs.options), ["Less than one year", "1-3 years", "3-5 years"])
  assert.equal(yrs.required, true)
  const buttons = byLabel(ask, "Web3")
  assert.equal(buttons.kind, "buttons")
  assert.deepEqual(plain(buttons.options), ["Yes", "No"])
  assert.ok(!ask.some((f) => /SMS|Race/.test(f.label)), ask.map((f) => f.label).join(" | "))
  assert.deepEqual(plain(result.check.map((c) => c.label)), ["Do you have professional experience in Web3 or blockchain?"])
})

test("AI-unknown questions stay empty and are listed with the reason", async () => {
  const window = load(`
    <form>
      <label for="fn">First name</label><input id="fn">
      <label for="em">Email</label><input id="em">
      <label for="visa">Will you require visa sponsorship? *</label><input id="visa">
    </form>`)
  const { result } = await fill(window, {
    "visa sponsorship": { status: "unknown", note: "Not in your resume or saved answers." },
  })
  assert.equal(value(window, "#visa"), "")
  assert.deepEqual(plain(result.needsYou), [{ label: "Will you require visa sponsorship?", note: "Not in your resume or saved answers.", required: true }])
  assert.equal(window.document.getElementById("visa").getAttribute("data-relay-filled"), "unknown")
})

test("a newsletter box is not an application form", () => {
  const window = load(`
    <main><h1>Senior Backend Engineer</h1><a href="/apply">Apply</a></main>
    <footer><form><label for="nl">Email</label><input id="nl" type="email"><button>Subscribe</button></form></footer>`)
  assert.equal(window.RelayFill.scan(window.document).form, false)
})

test("unlabeled fields don't borrow a neighbour's label", async () => {
  const window = load(`
    <form><div class="form-fields">
      <label for="fn">First name</label><input id="fn">
      <label for="em">Email</label><input id="em">
      <input id="mystery">
    </div></form>`)
  await fill(window)
  assert.equal(value(window, "#fn"), "Test")
  assert.equal(value(window, "#mystery"), "")
})

test("too-long answers are reported, not cut off; numbers stay numbers", async () => {
  const window = load(`
    <form>
      <label for="fn">First name</label><input id="fn">
      <label for="em">Email</label><input id="em" type="email">
      <label for="cl">Cover letter</label><textarea id="cl" maxlength="10"></textarea>
      <label for="yrs">Years of experience</label><input id="yrs" type="number">
    </form>`)
  const { result } = await fill(window, { "Years of experience": { status: "sure", value: "1.5" } })
  assert.equal(value(window, "#cl"), "")
  assert.ok(result.needsYou.some((n) => n.label === "Cover letter" && /10-character/.test(n.note)))
  assert.equal(value(window, "#yrs"), "1", "1.5 years is never rounded up")
})

test("filling twice changes nothing the second time", async () => {
  const window = load(`<form><label for="fn">First name</label><input id="fn"><label for="em">Email</label><input id="em"></form>`)
  const first = await fill(window)
  window.document.getElementById("fn").value = "Edited"
  const second = await fill(window)
  assert.equal(first.result.filled.length, 2)
  assert.equal(second.result.filled.length, 0)
  assert.equal(value(window, "#fn"), "Edited")
})

test("finds the apply email, including Cloudflare-protected addresses and the subject", () => {
  const window = load(`
    <div class="modal"><p>To apply to this job please send an email directly to
      <a href="/cdn-cgi/l/email-protection#e29687818a888d8091a2848e97878c81879690838b8c8b8c85cc818d8f">[email&#160;protected]</a></p>
      <p>with the email title [Full-Stack Developer @ Fluence International, Inc.]</p></div>
    <footer>Contact press@example.com for media.</footer>`)
  const found = window.RelayFill.findApplyEmail(window.document)
  assert.equal(found.emails[0].email, "techjobs@fluencetraining.com")
  assert.equal(found.subject, "Full-Stack Developer @ Fluence International, Inc.")
  assert.ok(!found.emails.some((e) => e.email === "press@example.com"), "unrelated addresses are ignored")
})
