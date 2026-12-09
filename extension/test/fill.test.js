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
  await window.RelayFill.loadChoices(window.document, fields)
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

/**
 * A stand-in for React-Select (what Greenhouse uses): the input is inside a
 * "control" box, options exist only while the menu is open, the chosen
 * value shows in a separate element. searchable=false gives a read-only
 * input; load(query) gives options after typing, like a school search.
 */
function reactSelect(window, { id, options = [], searchable = false, load = null }) {
  const d = window.document
  const container = d.getElementById(`${id}-box`)
  container.innerHTML =
    `<div class="select__control"><div class="select__value-container"><div class="select__placeholder">Select...</div>` +
    `<input id="${id}" role="combobox" aria-autocomplete="list" aria-expanded="false" ${searchable ? "" : "readonly inputmode=\"none\""}></div></div>`
  const control = container.querySelector(".select__control")
  const input = d.getElementById(id)
  const state = { value: null }
  let menu = null
  const close = () => {
    if (menu) menu.remove()
    menu = null
  }
  const show = (items) => {
    close()
    menu = d.createElement("div")
    menu.className = "select__menu"
    menu.innerHTML = items.length
      ? items.map((o) => `<div class="select__option">${o}</div>`).join("")
      : '<div class="select__menu-notice">No options</div>'
    for (const el of menu.querySelectorAll(".select__option")) {
      el.addEventListener("click", () => {
        state.value = el.textContent
        control.querySelector(".select__value-container").firstChild.outerHTML = `<div class="select__single-value">${el.textContent}</div>`
        input.value = ""
        close()
      })
    }
    container.appendChild(menu)
  }
  control.addEventListener("mousedown", () => {
    if (d.activeElement === input) show(load ? [] : options)
  })
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close()
  })
  input.addEventListener("input", () => {
    if (load) setTimeout(() => show(load(input.value)), 300)
    else show(options.filter((o) => o.toLowerCase().includes(input.value.toLowerCase())))
  })
  return state
}

test("custom dropdowns (React-Select): options are read, the AI's choice is clicked", async () => {
  const window = load(`
    <form>
      <label for="first_name">First Name *</label><input id="first_name">
      <label for="email">Email *</label><input id="email">
      <div class="field"><label for="school">School</label><div id="school-box"></div></div>
      <div class="field"><label for="degree">Degree</label><div id="degree-box"></div></div>
      <div class="field"><label for="math">How did you perform in mathematics at high school? *</label><div id="math-box"></div></div>
      <div class="field"><label for="country">In which country do you currently work? *</label><div id="country-box"></div></div>
      <div class="field"><label for="ai">During this application process I agree to use only my own words *</label><div id="ai-box"></div></div>
      <div class="field"><label for="nat">Please indicate your nationality *</label><div id="nat-box"></div></div>
    </form>`)
  const school = reactSelect(window, {
    id: "school",
    searchable: true,
    load: (q) => (q.toLowerCase().startsWith("univ") ? ["University of Lahore", "University of the Punjab"] : []),
  })
  const degree = reactSelect(window, { id: "degree", options: ["High School", "Bachelor's Degree", "Master's Degree"] })
  const math = reactSelect(window, { id: "math", options: ["Top 10%", "Above average", "Average"] })
  const country = reactSelect(window, { id: "country", searchable: true, options: ["Germany", "Pakistan", "Poland"] })
  const ai = reactSelect(window, { id: "ai", options: ["Acknowledge/Confirm"] })
  const nat = reactSelect(window, { id: "nat", searchable: true, options: ["German", "Pakistani"] })

  const { ask, fields, result } = await fill(window, {
    School: { status: "sure", value: "University of the Punjab" },
    Degree: { status: "sure", choices: ["Bachelor's Degree"] },
    mathematics: { status: "unknown", note: "Not in your resume." },
  })

  // Options were read from the opened menus (and the menus closed again).
  assert.deepEqual(plain(byLabel(ask, "Degree").options), ["High School", "Bachelor's Degree", "Master's Degree"])
  assert.equal(byLabel(ask, "Degree").searchable, false)
  assert.equal(window.document.querySelector(".select__menu"), null)

  assert.equal(school.value, "University of the Punjab", "searched, then picked")
  assert.equal(degree.value, "Bachelor's Degree")
  assert.equal(country.value, "Pakistan", "the candidate's country, picked locally")
  assert.equal(math.value, null)
  assert.equal(ai.value, null, "consent left to the candidate")
  assert.equal(nat.value, null, "nationality left to the candidate")
  assert.ok(!ask.some((f) => /own words|nationality/.test(f.label)), ask.map((f) => f.label).join(" | "))

  // Marks go on the visible box, not the hidden input.
  const markOf = (id) => window.document.getElementById(`${id}-box`).querySelector(".select__control").getAttribute("data-relay-filled")
  assert.equal(markOf("degree"), "sure")
  assert.equal(markOf("math"), "unknown")
  assert.equal(markOf("ai"), "unknown")
  const needs = result.needsYou.map((n) => n.label)
  assert.ok(needs.some((l) => /mathematics/.test(l)) && needs.some((l) => /own words/.test(l)) && needs.some((l) => /nationality/.test(l)), needs.join(" | "))
  assert.ok(fields.every((f) => f.kind !== "combobox" || f.answered === false))

  // The user picks the answers Relay left; on submit, only theirs is kept
  // (not the AI's unchanged picks, consent or nationality).
  const pick = (id, text) => {
    const box = window.document.getElementById(`${id}-box`)
    box.querySelector(".select__value-container").firstChild.outerHTML = `<div class="select__single-value">${text}</div>`
  }
  pick("math", "Top 10%")
  pick("ai", "Yes")
  pick("nat", "Pakistani")
  const captured = plain(window.RelayFill.captureAnswers(window.document))
  assert.deepEqual(captured, [
    { label: "How did you perform in mathematics at high school?", type: "combobox", value: "Top 10%" },
  ])
})

test("a dropdown that already has a value is left alone", async () => {
  const window = load(`
    <form>
      <label for="first_name">First Name</label><input id="first_name">
      <label for="email">Email</label><input id="email">
      <div class="field"><label for="degree">Degree</label><div id="degree-box"></div></div>
    </form>`)
  reactSelect(window, { id: "degree", options: ["High School", "Bachelor's Degree"] })
  window.document.querySelector("#degree-box .select__placeholder").outerHTML = '<div class="select__single-value">High School</div>'
  const { fields } = await fill(window)
  assert.equal(byLabel(fields, "Degree").answered, true)
})

test("on submit, only answers the user typed or changed are captured", async () => {
  const window = load(`
    <form>
      <label for="first_name">First Name</label><input id="first_name">
      <label for="email">Email</label><input id="email">
      <label for="why">Why do you want to work here?</label><textarea id="why"></textarea>
      <label for="math">How did you perform in mathematics at high school?</label>
      <select id="math"><option value="">Select...</option><option>Top 10%</option><option>Average</option></select>
      <fieldset><legend>Are you willing to travel 2-4 times a year?</legend>
        <label><input type="radio" name="travel" value="y"> Yes</label>
        <label><input type="radio" name="travel" value="n"> No</label></fieldset>
      <label for="kept">What is your favourite language?</label><input id="kept">
      <label for="g">Gender</label><select id="g"><option value="">Select</option><option>Female</option></select>
      <label><input type="checkbox" id="consent"> I agree to the privacy policy</label>
      <button type="submit" id="go">Submit application</button>
    </form>`)
  const d = window.document
  await fill(window, {
    "Why do you want": { status: "check", value: "I like the product." },
    "favourite language": { status: "sure", value: "Python" },
  })

  // The user answers what Relay couldn't, and rewrites one AI answer.
  d.getElementById("math").value = "Top 10%"
  d.querySelector("input[name=travel][value=y]").checked = true
  d.getElementById("why").value = "I have used Ubuntu for years."
  d.getElementById("g").value = "Female"
  d.getElementById("consent").checked = true

  const items = plain(window.RelayFill.captureAnswers(d))
  assert.deepEqual(items.map((i) => i.label).sort(), [
    "Are you willing to travel 2-4 times a year?",
    "How did you perform in mathematics at high school?",
    "Why do you want to work here?",
  ])
  assert.deepEqual(items.find((i) => i.label.startsWith("How did")).choices, ["Top 10%"])
  assert.deepEqual(items.find((i) => i.label.startsWith("Are you")).choices, ["Yes"])
  assert.equal(items.find((i) => i.label.startsWith("Why")).value, "I have used Ubuntu for years.")

  // Page scripts can't trigger the capture (only real clicks count).
  let sent = null
  window.RelayFill.watchSubmit(d, (captured) => (sent = captured))
  d.getElementById("go").click()
  assert.equal(sent, null)
})

test("personal answers: only when the user allows it, never ID numbers or consent", async () => {
  const html = `
    <form>
      <label for="g">Gender</label><select id="g"><option value="">Select</option><option>Female</option><option>Male</option></select>
      <label for="vet">Veteran Status</label><select id="vet"><option value="">Select</option><option>I am not a protected veteran</option></select>
      <label for="pp">Passport number</label><input id="pp">
      <label for="cr">Have you ever been convicted of a felony?</label><select id="cr"><option value="">Select</option><option>No</option></select>
      <label><input type="checkbox" id="ok"> I agree to the privacy policy</label>
    </form>`

  // Off (the default): nothing personal goes to the server or is captured.
  let window = load(html)
  let d = window.document
  let plan = window.RelayFill.localPlan(window.RelayFill.scan(d).fields, KIT)
  assert.equal(plan.ask.length, 0)
  d.getElementById("g").value = "Female"
  assert.deepEqual(plain(window.RelayFill.captureAnswers(d)), [])

  // On: personal questions go to the server (for the user's saved answer),
  // ID numbers and legal history still don't.
  window = load(html)
  d = window.document
  const { fields } = window.RelayFill.scan(d)
  plan = window.RelayFill.localPlan(fields, { ...KIT, personal_answers: true })
  assert.deepEqual(plain(plan.ask.map((f) => f.label).sort()), ["Gender", "Veteran Status"])
  const gender = byLabel(plan.ask, "Gender")
  plan.answers[gender.id] = { status: "sure", choices: ["Female"], note: "Your answer from an earlier application." }
  await window.RelayFill.apply(d, fields, plan.answers, null)
  assert.equal(d.getElementById("g").value, "Female")

  d.getElementById("vet").value = "I am not a protected veteran"
  d.getElementById("pp").value = "AB1234567"
  d.getElementById("cr").value = "No"
  d.getElementById("ok").checked = true
  // Gender was filled by Relay and left as is: only the veteran answer is new.
  assert.deepEqual(plain(window.RelayFill.captureAnswers(d, { personal: true })), [
    { label: "Veteran Status", type: "select", choices: ["I am not a protected veteran"], personal: true },
  ])
})
