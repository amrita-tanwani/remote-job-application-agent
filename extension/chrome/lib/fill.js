/*
 * Relay form filler. Runs inside the job page (each frame) as a content
 * script, so page scripts can't read the data passed to it; values only
 * reach the page through the fields this fills.
 *
 * Rules:
 *  - fills empty fields only, never overwrites what's there
 *  - never touches checkboxes, consent boxes or demographic (EEO) questions
 *  - never clicks Submit or any other button
 *  - fills a frame only if it looks like an application form (resume
 *    upload, or at least two of name/email/phone), so newsletter boxes and
 *    third-party widgets are left alone
 */
;(function (root) {
  "use strict"

  const TEXT_TYPES = new Set(["", "text", "email", "tel", "url", "number", "search"])

  // Questions the candidate must answer themselves.
  const SENSITIVE =
    /\b(gender|sex|race|racial|ethnic|ethnicity|hispanic|latin[oax]|veteran|disabilit\w*|pronouns?|sexual|orientation|transgender|date of birth|birth ?date|dob|age|social security|ssn|national (id|insurance)|passport|religio\w*|marital|criminal|convicted)\b/i

  // Name fields that are about someone else.
  const NOT_CANDIDATE =
    /\b(company|employer|school|university|college|reference|referr\w*|manager|recruiter|emergency|business|organi[sz]ation|user ?name|account|card|hiring)\b/i

  const RULES = [
    ["email", /\be-?mail\b/i],
    ["first_name", /\b(first|given|fore)[\s_-]?name\b|^first$|\bfname\b|first_name/i],
    ["last_name", /\b(last|family|sur)[\s_-]?name\b|^surname$|\blname\b|last_name/i],
    ["full_name", /\b(full[\s_-]?name|your name|legal name|candidate name|applicant name)\b|^name\b|^\s*name\s*$/i],
    ["phone", /\b(phone|mobile|cell|telephone|tel)\b/i],
    ["linkedin", /linked[\s_-]?in/i],
    ["github", /git[\s_-]?hub/i],
    ["portfolio", /\b(portfolio|personal (web)?site|website|personal url|blog)\b/i],
    ["country", /\bcountry\b/i],
    ["location", /\b(location|city|where are you (based|located)|current address|based in)\b/i],
    ["years_experience", /\byears? of (\w+ )?experience\b|\bhow many years\b/i],
    ["current_title", /\bcurrent (job )?(title|role|position)\b/i],
    ["cover_note", /\bcover[\s_-]?letter\b|\bcoverletter\b|\badditional information\b|\bmessage to (the )?hiring\b|\banything else\b/i],
  ]

  const AUTOCOMPLETE = {
    "given-name": "first_name",
    "family-name": "last_name",
    name: "full_name",
    email: "email",
    tel: "phone",
    "tel-national": "phone",
    "country-name": "country",
    country: "country",
    "address-level2": "location",
    "organization-title": "current_title",
  }

  const STOPWORDS = new Set(
    "the a an and or of to for in on at with your you are is do does did have has what which how why when where who would will can could please our this that be as from about any".split(
      " ",
    ),
  )

  // ------------------------------------------------------------ text helpers

  function clean(text) {
    return String(text == null ? "" : text)
      .replace(/[✱*✱]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  }

  /** Text of a node without the controls inside it (a <label> may wrap a <select>). */
  function textWithoutControls(node) {
    if (!node) return ""
    const copy = node.cloneNode(true)
    copy.querySelectorAll("input, select, textarea, option, button, script, style").forEach((n) => n.remove())
    return clean(copy.textContent)
  }

  function tokens(text) {
    return clean(text)
      .toLowerCase()
      .replace(/[^a-z0-9+#. ]/g, " ")
      .split(/\s+/)
      .map((w) => w.replace(/\.+$/, ""))
      .filter((w) => w.length > 1 && !STOPWORDS.has(w))
  }

  function similarity(a, b) {
    const x = new Set(tokens(a))
    const y = new Set(tokens(b))
    if (x.size < 2 || y.size < 2) return clean(a).toLowerCase() === clean(b).toLowerCase() && x.size ? 1 : 0
    let shared = 0
    x.forEach((w) => {
      if (y.has(w)) shared += 1
    })
    return (2 * shared) / (x.size + y.size)
  }

  // ---------------------------------------------------------------- the DOM

  function win(el) {
    return el.ownerDocument.defaultView
  }

  function isHidden(el) {
    if (el.hidden || el.closest("[hidden], [aria-hidden='true'], [inert]")) return true
    const view = win(el)
    for (let node = el; node && node.nodeType === 1; node = node.parentElement) {
      const style = view.getComputedStyle(node)
      if (style.display === "none" || style.visibility === "hidden") return true
    }
    return false
  }

  function controlsIn(node) {
    return Array.from(node.querySelectorAll("input, textarea, select")).filter(
      (n) => (n.getAttribute("type") || "").toLowerCase() !== "hidden",
    )
  }

  /** { text, raw }: the question for a control; raw keeps the "*" marker. */
  function labelFor(el) {
    const doc = el.ownerDocument
    const parts = []
    const raw = []
    if (el.labels) {
      Array.from(el.labels).forEach((l) => {
        parts.push(textWithoutControls(l))
        raw.push(l.textContent || "")
      })
    }
    const labelledby = el.getAttribute("aria-labelledby")
    if (labelledby) {
      labelledby.split(/\s+/).forEach((id) => {
        const node = doc.getElementById(id)
        if (node) {
          parts.push(textWithoutControls(node))
          raw.push(node.textContent || "")
        }
      })
    }
    const aria = el.getAttribute("aria-label")
    if (aria) parts.push(aria)

    let text = clean(parts.join(" "))
    if (!text) {
      // ATS layouts that put the question in a sibling element (Lever,
      // Ashby, Workable...). Only when the container holds just this
      // control, so a field never borrows another field's label.
      const container = el.closest(
        ".application-question, .application-field, .field, .form-group, .form-field, fieldset, [class*='question' i], [class*='field' i], li",
      )
      const label =
        container &&
        controlsIn(container).length === 1 &&
        container.querySelector("label, legend, .application-label, [class*='label' i], [class*='title' i]")
      if (label && !label.contains(el)) {
        text = textWithoutControls(label)
        raw.push(label.textContent || "")
      }
    }
    return { text, raw: raw.join(" ") }
  }

  function attributeHints(el) {
    return clean(
      [el.name, el.id, el.getAttribute("placeholder"), el.getAttribute("data-qa"), el.getAttribute("data-testid")]
        .filter(Boolean)
        .join(" ")
        .replace(/[_\-[\]]+/g, " ")
        .replace(/([a-z])([A-Z])/g, "$1 $2"),
    )
  }

  function isRequired(el, rawLabel) {
    return Boolean(
      el.required || el.getAttribute("aria-required") === "true" || /[*✱]|\brequired\b/i.test(rawLabel),
    )
  }

  // --------------------------------------------------------- classification

  function classify(el, label, hints) {
    const auto = (el.getAttribute("autocomplete") || "").toLowerCase().split(/\s+/).pop()
    if (AUTOCOMPLETE[auto]) return AUTOCOMPLETE[auto]

    for (const source of [label, hints]) {
      if (!source) continue
      for (const [key, pattern] of RULES) {
        if (!pattern.test(source)) continue
        if (["full_name", "first_name", "last_name", "email", "phone"].includes(key) && NOT_CANDIDATE.test(source)) continue
        if (key === "location" && /\b(preferred|desired|willing|relocat\w*)\b/i.test(source)) continue
        if (key === "cover_note" && el.tagName !== "TEXTAREA") continue
        return key
      }
    }
    // Input type alone, unless the label says it's about someone else.
    if (NOT_CANDIDATE.test(`${label} ${hints}`)) return null
    if (el.type === "email") return "email"
    if (el.type === "tel") return "phone"
    return null
  }

  function bestAnswer(label, answers) {
    let best = null
    for (const item of answers) {
      const score = similarity(label, item.question)
      if (score > (best ? best.score : 0)) best = { score, answer: item.answer, question: item.question }
    }
    return best
  }

  function candidateValue(key, kit) {
    const c = kit.candidate || {}
    switch (key) {
      case "cover_note":
        return kit.cover_note || null
      case "years_experience":
        return c.years_experience == null ? null : String(c.years_experience)
      default:
        return c[key] == null || c[key] === "" ? null : String(c[key])
    }
  }

  // ----------------------------------------------------------- set values

  function fire(el, type) {
    el.dispatchEvent(new (win(el).Event)(type, { bubbles: true }))
  }

  function setValue(el, value) {
    const view = win(el)
    const proto = el.tagName === "TEXTAREA" ? view.HTMLTextAreaElement.prototype : view.HTMLInputElement.prototype
    const setter = Object.getOwnPropertyDescriptor(proto, "value").set
    // Native setter: React and other frameworks track the value property.
    setter.call(el, value)
    fire(el, "input")
    fire(el, "change")
    fire(el, "blur")
    return el.value === value
  }

  function optionScore(optionText, value) {
    const o = clean(optionText).toLowerCase()
    const v = clean(value).toLowerCase()
    if (!o || !v) return 0
    if (o === v) return 3
    if (v.length >= 3 && o.includes(v)) return 2
    if (o.length >= 2 && (v.startsWith(o + " ") || v.startsWith(o + ",") || v.startsWith(o + "."))) return 2
    return 0
  }

  function yearsScore(optionText, years) {
    const numbers = (optionText.match(/\d+(\.\d+)?/g) || []).map(Number)
    if (!numbers.length) return 0
    if (numbers.length >= 2) return years >= numbers[0] && years <= numbers[1] ? 2 : 0
    if (/\+|more|over|above/i.test(optionText)) return years >= numbers[0] ? 1 : 0
    if (/less|under|below|fewer/i.test(optionText)) return years < numbers[0] ? 1 : 0
    return Math.floor(years) === numbers[0] ? 2 : 0
  }

  function isPlaceholderOption(option) {
    return !option.value || /^(select|choose|please|--|—)/i.test(clean(option.textContent))
  }

  function selectHasChoice(select) {
    const option = select.options[select.selectedIndex]
    return Boolean(option && !isPlaceholderOption(option))
  }

  function setSelect(select, value, key) {
    let best = null
    Array.from(select.options).forEach((option, index) => {
      if (option.disabled || isPlaceholderOption(option)) return
      let score = Math.max(optionScore(option.textContent, value), optionScore(option.value, value))
      if (key === "years_experience" && !Number.isNaN(Number(value))) {
        score = Math.max(score, yearsScore(option.textContent, Number(value)))
      }
      if (score > (best ? best.score : 0)) best = { score, index }
    })
    if (!best) return false
    const view = win(select)
    const setter = Object.getOwnPropertyDescriptor(view.HTMLSelectElement.prototype, "value").set
    setter.call(select, select.options[best.index].value)
    fire(select, "input")
    fire(select, "change")
    return select.selectedIndex === best.index
  }

  function decodeBase64(base64) {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return bytes
  }

  function acceptsFile(input, resume) {
    const accept = (input.getAttribute("accept") || "").toLowerCase()
    if (!accept) return true
    const ext = "." + resume.name.split(".").pop().toLowerCase()
    return accept
      .split(",")
      .map((s) => s.trim())
      .some((a) => a === ext || a === resume.type || a === "*/*" || (a.endsWith("/*") && resume.type.startsWith(a.slice(0, -1))))
  }

  function attachFile(input, resume) {
    const view = win(input)
    if (!view.DataTransfer) return false
    const file = new view.File([decodeBase64(resume.base64)], resume.name, { type: resume.type })
    const transfer = new view.DataTransfer()
    transfer.items.add(file)
    input.files = transfer.files
    fire(input, "input")
    fire(input, "change")
    return Boolean(input.files && input.files.length === 1)
  }

  function mark(el) {
    el.setAttribute("data-relay-filled", "1")
    el.style.setProperty("outline", "2px solid rgba(79, 70, 229, 0.6)", "important")
    el.style.setProperty("outline-offset", "1px", "important")
  }

  // ---------------------------------------------------------------- planning

  function shortLabel(text, el) {
    const label = clean(text) || clean(el.getAttribute("placeholder")) || clean(el.name) || "Unnamed field"
    return label.length > 80 ? label.slice(0, 77) + "…" : label
  }

  function radioGroupLabel(radio) {
    const fieldset = radio.closest("fieldset")
    const legend = fieldset && fieldset.querySelector("legend")
    if (legend) return textWithoutControls(legend)
    const group = radio.closest("[role='radiogroup']")
    if (group) {
      const by = group.getAttribute("aria-labelledby")
      const node = by && radio.ownerDocument.getElementById(by.split(/\s+/)[0])
      if (node) return textWithoutControls(node)
      if (group.getAttribute("aria-label")) return clean(group.getAttribute("aria-label"))
    }
    const container = radio.closest(".application-question, .field, .form-group, [class*='question' i]")
    // Only a container that holds this one radio group.
    if (!container || controlsIn(container).some((n) => n.name !== radio.name)) return ""
    const label = container.querySelector(".application-label, legend, [class*='label' i], [class*='title' i]")
    return label && !label.querySelector("input") ? textWithoutControls(label) : ""
  }

  function radioOptionLabel(radio) {
    if (radio.labels && radio.labels.length) return textWithoutControls(radio.labels[0])
    return clean(radio.getAttribute("aria-label") || radio.value)
  }

  function plan(doc, kit) {
    const answers = (kit.answers || []).filter((a) => a && a.question && a.answer)
    const fields = []
    const skipped = []
    const usedAnswers = new Set()

    const controls = doc.querySelectorAll("input, textarea, select")
    controls.forEach((el) => {
      const tag = el.tagName
      const type = (el.getAttribute("type") || "").toLowerCase()
      if (el.disabled || el.readOnly) return
      if (tag === "INPUT" && type === "file") {
        const { text: label, raw } = labelFor(el)
        fields.push({ el, kind: "file", label, hints: attributeHints(el), required: isRequired(el, raw) })
        return
      }
      if (tag === "INPUT" && !TEXT_TYPES.has(type)) return
      if (isHidden(el)) return
      if (el.getAttribute("role") === "combobox" || el.getAttribute("aria-autocomplete") === "list") {
        // Custom dropdowns can't be set reliably: leave them to the user.
        const { text: label, raw } = labelFor(el)
        if (isRequired(el, raw) && !el.value) skipped.push({ el, label: shortLabel(label, el) })
        return
      }

      const { text: label, raw } = labelFor(el)
      const hints = attributeHints(el)
      const required = isRequired(el, raw)
      const filled = tag === "SELECT" ? selectHasChoice(el) : Boolean(el.value && el.value.trim())
      if (filled) return

      const question = label || hints
      if (SENSITIVE.test(question)) {
        if (required) skipped.push({ el, label: shortLabel(label, el) })
        return
      }

      const answer = question ? bestAnswer(question, answers) : null
      const key = classify(el, label, hints)
      let value = null
      let source = null

      if (answer && answer.score >= 0.8) {
        value = answer.answer
        source = "answer"
      } else if (key && candidateValue(key, kit)) {
        value = candidateValue(key, kit)
        source = key
      } else if (answer && answer.score >= 0.6) {
        value = answer.answer
        source = "answer"
      }

      if (value == null) {
        if (required) skipped.push({ el, label: shortLabel(label, el) })
        return
      }
      if (source === "answer") usedAnswers.add(answer.question)
      fields.push({ el, kind: tag === "SELECT" ? "select" : "text", key: source, value, label, required })
    })

    // Checkboxes (consent, terms) are never ticked; required ones are listed.
    doc.querySelectorAll("input[type='checkbox']").forEach((box) => {
      if (box.disabled || box.checked || isHidden(box)) return
      const { text, raw } = labelFor(box)
      if (isRequired(box, raw)) skipped.push({ el: box, label: shortLabel(text, box) })
    })

    // Radio questions, only from approved answers ("Yes"/"No" and similar).
    const groups = new Map()
    doc.querySelectorAll("input[type='radio']").forEach((radio) => {
      if (radio.disabled || !radio.name) return
      const list = groups.get(radio.name) || []
      list.push(radio)
      groups.set(radio.name, list)
    })
    groups.forEach((radios) => {
      if (radios.some((r) => r.checked)) return
      const question = radioGroupLabel(radios[0])
      if (!question) return
      const required = radios.some((r) => r.required)
      if (SENSITIVE.test(question)) {
        if (required) skipped.push({ el: radios[0], label: shortLabel(question, radios[0]) })
        return
      }
      const answer = bestAnswer(question, answers)
      if (!answer || answer.score < 0.8) {
        if (required) skipped.push({ el: radios[0], label: shortLabel(question, radios[0]) })
        return
      }
      let best = null
      radios.forEach((radio) => {
        const score = optionScore(radioOptionLabel(radio), answer.answer)
        if (score > (best ? best.score : 0)) best = { score, radio }
      })
      if (best) fields.push({ el: best.radio, kind: "radio", key: "answer", value: answer.answer, label: question, required })
      else if (required) skipped.push({ el: radios[0], label: shortLabel(question, radios[0]) })
    })

    return { fields, skipped }
  }

  function looksLikeApplication(fields) {
    const identity = new Set(
      fields.filter((f) => ["first_name", "last_name", "full_name", "email", "phone"].includes(f.key)).map((f) => f.key),
    )
    const resumeInput = fields.some((f) => f.kind === "file" && /resume|cv\b|curriculum/i.test(f.label + " " + f.hints))
    return resumeInput || identity.size >= 2
  }

  function pickResumeInput(files) {
    const named = files.filter((f) => /resume|\bcv\b|curriculum/i.test(f.label + " " + f.hints) && !/cover/i.test(f.label + " " + f.hints))
    if (named.length) return named[0]
    const others = files.filter((f) => !/cover|photo|picture|avatar|image|transcript|portfolio/i.test(f.label + " " + f.hints))
    return others.length === 1 && files.length === 1 ? others[0] : null
  }

  // ------------------------------------------------------------------ public

  /**
   * Fill the application form in this document.
   * kit: from /extension/client/sessions/<id>/kit
   * resume: { name, type, base64 } or null
   */
  function fillDocument(doc, kit, resume) {
    const { fields, skipped } = plan(doc, kit)
    const result = {
      frame: (doc.location && doc.location.host) || "",
      form: false,
      filled: [],
      needsYou: [],
      resume: "not_needed",
    }

    if (!looksLikeApplication(fields)) return result
    result.form = true

    for (const field of fields) {
      if (field.kind === "file") continue
      let ok = false
      try {
        if (field.kind === "radio") {
          field.el.click()
          ok = field.el.checked
          if (ok) {
            fire(field.el, "change")
            mark(field.el.labels && field.el.labels[0] ? field.el.labels[0] : field.el)
          }
        } else if (field.kind === "select") {
          ok = setSelect(field.el, field.value, field.key)
          if (ok) mark(field.el)
        } else {
          const max = field.el.maxLength
          if (max > 0 && field.value.length > max) {
            result.needsYou.push(`${shortLabel(field.label, field.el)} (limit ${max} characters)`)
            continue
          }
          let value = field.value
          if (field.el.type === "number") {
            const number = Number.parseFloat(value)
            if (Number.isNaN(number)) continue
            value = String(Math.floor(number))
          }
          ok = setValue(field.el, value)
          if (ok) mark(field.el)
        }
      } catch (error) {
        ok = false
      }
      if (ok) result.filled.push({ label: shortLabel(field.label, field.el), field: field.key })
      else if (field.required) result.needsYou.push(shortLabel(field.label, field.el))
    }

    const files = fields.filter((f) => f.kind === "file")
    const target = pickResumeInput(files)
    if (target) {
      if (target.el.files && target.el.files.length) result.resume = "already_attached"
      else if (!resume) result.resume = "unavailable"
      else if (!acceptsFile(target.el, resume)) result.resume = "wrong_type"
      else result.resume = attachFile(target.el, resume) ? "attached" : "failed"
      if (result.resume === "attached") mark(target.el.closest("label, .field, .form-group, div") || target.el)
      if (["unavailable", "wrong_type", "failed"].includes(result.resume)) {
        result.needsYou.push(shortLabel(target.label || "Resume", target.el))
      }
    } else if (files.length) {
      result.resume = "no_match"
    }

    skipped.forEach((s) => result.needsYou.push(s.label))
    result.needsYou = Array.from(new Set(result.needsYou))
    return result
  }

  const api = { fillDocument, _internal: { classify, similarity, labelFor, plan } }
  root.RelayFill = api
  if (typeof module !== "undefined" && module.exports) module.exports = api
})(typeof globalThis !== "undefined" ? globalThis : this)
