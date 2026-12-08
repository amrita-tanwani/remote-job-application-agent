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
    portfolio: "https://test.dev",
    years_experience: 1.5,
    current_title: "Backend Developer",
  },
  cover_note: "Dear Hiring Team, I build Python APIs with FastAPI.",
  answers: [
    { question: "What are your salary expectations?", answer: "USD 2,000 per month" },
    { question: "Are you authorized to work in the US?", answer: "Yes" },
    { question: "Why do you want to join Example Co?", answer: "I like the product." },
  ],
}

function load(html) {
  const dom = new JSDOM(`<!doctype html><html><body>${html}</body></html>`, {
    runScripts: "outside-only",
    url: "https://boards.example.com/apply",
  })
  dom.window.eval(SOURCE)
  return dom.window
}

const value = (window, selector) => window.document.querySelector(selector).value

test("Greenhouse-style form: fills identity, answers and selects; leaves the rest", () => {
  const window = load(`
    <form id="application_form">
      <div class="field"><label for="first_name">First Name <span>*</span></label>
        <input type="text" id="first_name" name="job_application[first_name]" aria-required="true"></div>
      <div class="field"><label for="last_name">Last Name *</label>
        <input type="text" id="last_name" name="job_application[last_name]"></div>
      <div class="field"><label for="email">Email *</label>
        <input type="text" id="email" name="job_application[email]"></div>
      <div class="field"><label for="phone">Phone</label>
        <input type="text" id="phone" name="job_application[phone]"></div>
      <div class="field"><label for="resume">Resume/CV *</label>
        <input type="file" id="resume" name="job_application[resume]" accept=".pdf,.doc,.docx"></div>
      <div class="field"><label for="cover">Cover Letter</label>
        <textarea id="cover" name="job_application[cover_letter_text]"></textarea></div>
      <div class="field"><label for="q1">LinkedIn Profile</label>
        <input id="q1" name="job_application[answers_attributes][0][text_value]"></div>
      <div class="field"><label for="q2">What are your salary expectations? *</label>
        <input id="q2" name="job_application[answers_attributes][1][text_value]"></div>
      <div class="field"><label for="q3">Website</label><input id="q3"></div>
      <div class="field"><label for="g">Gender</label>
        <select id="g"><option value="">Please select</option><option>Male</option><option>Female</option></select></div>
      <div class="field"><label for="c">Country *</label>
        <select id="c" required><option value="">Select...</option><option value="PK">Pakistan</option><option value="US">United States</option></select></div>
      <div class="field"><label for="ref">Reference email</label><input id="ref" type="email"></div>
      <div class="field"><label for="pref">Preferred name</label><input id="pref" value="Tess"></div>
      <div class="field"><label for="hide">Hidden name</label><input id="hide" name="full_name" style="display:none"></div>
      <input type="hidden" name="token" value="abc">
      <label><input type="checkbox" id="consent" required> I agree to the privacy policy</label>
      <button type="submit" id="submit">Submit Application</button>
    </form>`)

  let submitted = false
  window.document.getElementById("application_form").addEventListener("submit", () => {
    submitted = true
  })
  const events = []
  window.document.getElementById("first_name").addEventListener("input", (e) => events.push(e.target.value))

  const result = window.RelayFill.fillDocument(window.document, KIT, null)

  assert.equal(result.form, true)
  assert.equal(value(window, "#first_name"), "Test")
  assert.equal(value(window, "#last_name"), "Candidate")
  assert.equal(value(window, "#email"), "test@example.com")
  assert.equal(value(window, "#phone"), "+92 300 1234567")
  assert.equal(value(window, "#cover"), KIT.cover_note)
  assert.equal(value(window, "#q1"), "https://linkedin.com/in/test")
  assert.equal(value(window, "#q2"), "USD 2,000 per month")
  assert.equal(value(window, "#q3"), "https://test.dev")
  assert.equal(value(window, "#c"), "PK")
  assert.deepEqual(events, ["Test"], "frameworks see an input event")

  // Never touched
  assert.equal(value(window, "#g"), "", "demographic question left to the user")
  assert.equal(value(window, "#ref"), "", "someone else's email is not the candidate's")
  assert.equal(value(window, "#pref"), "Tess", "existing values are kept")
  assert.equal(value(window, "#hide"), "", "hidden fields are skipped")
  assert.equal(window.document.getElementById("consent").checked, false)
  assert.ok(result.needsYou.includes("I agree to the privacy policy"), "required consent is listed for the user")
  assert.equal(value(window, "input[name=token]"), "abc")
  assert.equal(submitted, false, "never submits")

  // No resume passed: the upload is reported as needing the user.
  assert.equal(result.resume, "unavailable")
  assert.ok(result.needsYou.includes("Resume/CV"), result.needsYou.join(" | "))
})

test("Lever-style form: wrapped labels, URLs, radio answer, EEO select", () => {
  const window = load(`
    <form>
      <ul>
        <li class="application-question"><label>
          <div class="application-label">Full name<span class="required">✱</span></div>
          <div class="application-field"><input type="text" name="name" required></div></label></li>
        <li class="application-question"><label>
          <div class="application-label">Email<span class="required">✱</span></div>
          <div class="application-field"><input type="email" name="email" required></div></label></li>
        <li class="application-question"><label>
          <div class="application-label">Current company</div>
          <div class="application-field"><input type="text" name="org"></div></label></li>
        <li class="application-question"><label>
          <div class="application-label">LinkedIn URL</div>
          <div class="application-field"><input type="text" name="urls[LinkedIn]"></div></label></li>
        <li class="application-question"><label>
          <div class="application-label">GitHub URL</div>
          <div class="application-field"><input type="text" name="urls[GitHub]"></div></label></li>
        <li class="application-question">
          <div class="application-label">Are you authorized to work in the US?<span class="required">✱</span></div>
          <ul>
            <li><label><input type="radio" name="cards[0][field0]" value="Yes" required> Yes</label></li>
            <li><label><input type="radio" name="cards[0][field0]" value="No"> No</label></li>
          </ul></li>
        <li class="application-question"><label>
          <div class="application-label">Race</div>
          <select name="eeo[race]"><option value="">Select ...</option><option>Asian</option></select></label></li>
        <li class="application-question"><label>
          <div class="application-label">Additional information</div>
          <textarea name="comments"></textarea></label></li>
      </ul>
      <button type="submit">Submit application</button>
    </form>`)

  const result = window.RelayFill.fillDocument(window.document, KIT, null)
  assert.equal(result.form, true)
  assert.equal(value(window, "input[name=name]"), "Test Candidate")
  assert.equal(value(window, "input[name=email]"), "test@example.com")
  assert.equal(value(window, "input[name=org]"), "", "no data for the current company")
  assert.equal(value(window, "input[name='urls[LinkedIn]']"), "https://linkedin.com/in/test")
  assert.equal(value(window, "input[name='urls[GitHub]']"), "https://github.com/test")
  assert.equal(window.document.querySelector("input[value=Yes]").checked, true)
  assert.equal(window.document.querySelector("input[value=No]").checked, false)
  assert.equal(value(window, "select[name='eeo[race]']"), "")
  assert.equal(value(window, "textarea[name=comments]"), KIT.cover_note)
})

test("a newsletter box is not an application form", () => {
  const window = load(`
    <main><h1>Senior Backend Engineer</h1><a href="/apply">Apply</a></main>
    <footer><form><label for="nl">Email</label><input id="nl" type="email"><button>Subscribe</button></form></footer>`)
  const result = window.RelayFill.fillDocument(window.document, KIT, null)
  assert.equal(result.form, false)
  assert.equal(value(window, "#nl"), "")
})

test("unlabeled fields don't borrow a neighbour's label", () => {
  const window = load(`
    <form><div class="form-fields">
      <label for="fn">First name</label><input id="fn">
      <label for="em">Email</label><input id="em">
      <input id="mystery">
    </div></form>`)
  window.RelayFill.fillDocument(window.document, KIT, null)
  assert.equal(value(window, "#fn"), "Test")
  assert.equal(value(window, "#em"), "test@example.com")
  assert.equal(value(window, "#mystery"), "")
})

test("too-long text is reported, not cut off; numbers stay numbers", () => {
  const window = load(`
    <form>
      <label for="fn">First name</label><input id="fn">
      <label for="em">Email</label><input id="em" type="email">
      <label for="cl">Cover letter</label><textarea id="cl" maxlength="10"></textarea>
      <label for="yrs">Years of experience</label><input id="yrs" type="number">
    </form>`)
  const result = window.RelayFill.fillDocument(window.document, KIT, null)
  assert.equal(value(window, "#cl"), "")
  assert.ok(result.needsYou.some((t) => t.startsWith("Cover letter (limit 10")), result.needsYou.join(" | "))
  assert.equal(value(window, "#yrs"), "1", "1.5 years is never rounded up")
})

test("required custom dropdowns and unanswered questions are listed for the user", () => {
  const window = load(`
    <form>
      <label for="fn">First name</label><input id="fn">
      <label for="em">Email</label><input id="em">
      <label for="loc">Location *</label><input id="loc" role="combobox">
      <label for="notice">What is your notice period? *</label><input id="notice">
      <label for="why">Why do you want to join Example Co?</label><textarea id="why"></textarea>
    </form>`)
  const result = window.RelayFill.fillDocument(window.document, KIT, null)
  assert.equal(value(window, "#loc"), "", "comboboxes are left alone")
  assert.equal(value(window, "#why"), "I like the product.")
  assert.ok(result.needsYou.includes("Location"), result.needsYou.join(" | "))
  assert.ok(result.needsYou.includes("What is your notice period?"), result.needsYou.join(" | "))
})

test("filling twice changes nothing the second time", () => {
  const window = load(`
    <form><label for="fn">First name</label><input id="fn"><label for="em">Email</label><input id="em"></form>`)
  const first = window.RelayFill.fillDocument(window.document, KIT, null)
  window.document.getElementById("fn").value = "Edited"
  const second = window.RelayFill.fillDocument(window.document, KIT, null)
  assert.equal(first.filled.length, 2)
  assert.equal(second.filled.length, 0)
  assert.equal(value(window, "#fn"), "Edited")
})
