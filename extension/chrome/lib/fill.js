/*
 * Relay form engine. Runs inside the job page (each frame) as a content
 * script; page scripts can't read the data passed to it. Values reach the
 * page only through the fields it fills.
 *
 *   scan(doc)                 every question on the form: text, dropdowns,
 *                             radio groups, Yes/No buttons, checkbox groups,
 *                             type-ahead inputs, file uploads
 *   localPlan(fields, kit)    answers it knows without AI (name, email,
 *                             phone, links, location...)
 *   apply(doc, answers, resume)  fills them in, marks what to check
 *
 * Rules:
 *  - fills empty fields only, never overwrites what's there
 *  - never answers demographic (EEO), legal or consent questions
 *  - never presses Submit, Next, Upload or any other control button
 *  - only works on a frame that looks like an application form
 */
;(function (root) {
  "use strict"

  const TEXT_TYPES = new Set(["", "text", "email", "tel", "url", "number", "search"])
  const MAX_FIELDS = 80

  const SENSITIVE =
    /\b(gender|sex|race|racial|ethnic\w*|hispanic|latin[oax]|veteran|disabilit\w*|pronouns?|sexual|orientation|transgender|date of birth|birth ?date|dob|age|social security|ssn|national (id|insurance)|nationalit\w*|citizenship|passport|religio\w*|marital|criminal|convict\w*|arrest\w*|felony|background check|drug test)\b/i
  // ID numbers and legal history: never saved or filled, even with
  // personal answers switched on.
  const NEVER_SAVE =
    /\b(social security|ssn|national (id|insurance)|passport|criminal|convict\w*|arrest\w*|felony|background check|drug test)\b/i
  const CONSENT =
    /\b(consent|i agree|agree to|privacy policy|terms (and|&) conditions|terms of (use|service)|acknowledge|certify|attest|gdpr|data processing|text messages?|sms|whatsapp|marketing)\b/i

  // Name/email/phone fields that are about someone else.
  const NOT_CANDIDATE =
    /\b(company|employer|school|university|college|reference|referr\w*|manager|recruiter|emergency|business|organi[sz]ation|user ?name|account|card|hiring)\b/i

  // Buttons that do something other than answer a question.
  const ACTION_BUTTON =
    /\b(submit|apply|send|upload|replace|remove|delete|next|back|previous|continue|cancel|add|attach|browse|clear|close|menu|sign|log ?in|save|search|edit|show|hide|more|less)\b/i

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
    ["location", /\b(location|city|where are you (based|located)|current address|based in|place of residence)\b/i],
    ["current_title", /\bcurrent (job )?(title|role|position)\b/i],
    ["cover_note", /\bcover[\s_-]?letter\b|\bcoverletter\b|\badditional information\b|\bmessage to (the )?hiring\b/i],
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

  function cut(text, max) {
    const t = clean(text)
    return t.length > max ? t.slice(0, max - 1) + "…" : t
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

  function optionScore(optionText, value) {
    const o = clean(optionText).toLowerCase()
    const v = clean(value).toLowerCase()
    if (!o || !v) return 0
    if (o === v) return 3
    if (o.length >= 2 && new RegExp("^" + o.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\b").test(v)) return 2
    if (v.length >= 3 && o.includes(v)) return 2
    return similarity(o, v) >= 0.6 ? 1 : 0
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

  /**
   * Text of a node without its controls, option labels and buttons. With
   * dropOptionLabels, labels of radios/checkboxes (wrapping or for=) go too.
   */
  function textWithout(node, dropOptionLabels) {
    if (!node) return ""
    const doc = node.ownerDocument
    const copy = node.cloneNode(true)
    if (dropOptionLabels) {
      copy.querySelectorAll("label").forEach((l) => {
        const inner = l.querySelector("input")
        const target = !inner && l.getAttribute("for") ? doc.getElementById(l.getAttribute("for")) : null
        const control = inner || target
        if (control && ["radio", "checkbox"].includes((control.getAttribute("type") || "").toLowerCase())) l.remove()
      })
    }
    copy
      .querySelectorAll("input, select, textarea, option, button, script, style, svg, [role='option'], [role='listbox'], [role='radio']")
      .forEach((n) => n.remove())
    return clean(copy.textContent)
  }

  function controlsIn(node) {
    return Array.from(node.querySelectorAll("input, textarea, select, [role='radio'], [role='combobox']")).filter(
      (n) => (n.getAttribute("type") || "").toLowerCase() !== "hidden",
    )
  }

  function commonAncestor(els) {
    let node = els[0]
    while (node && !els.every((e) => node.contains(e))) node = node.parentElement
    return node || els[0].ownerDocument.body
  }

  /** The largest element around these controls that holds no other field. */
  function fieldContainer(els) {
    let node = commonAncestor(els)
    for (let i = 0; i < 6; i += 1) {
      const parent = node.parentElement
      if (!parent || parent.tagName === "FORM" || parent.tagName === "BODY") break
      const others = controlsIn(parent).filter((c) => !els.includes(c) && !els.some((e) => e.contains(c)))
      if (others.length) break
      // Stop before swallowing a neighbour's buttons (Yes/No groups).
      if (Array.from(parent.querySelectorAll("button[type='button']")).some((b) => !els.some((e) => e === b || e.contains(b)) && !node.contains(b))) break
      node = parent
    }
    return node
  }

  function ownLabel(el) {
    const doc = el.ownerDocument
    const parts = []
    const raw = []
    if (el.labels) {
      Array.from(el.labels).forEach((l) => {
        parts.push(textWithout(l))
        raw.push(l.textContent || "")
      })
    }
    const by = el.getAttribute("aria-labelledby")
    if (by) {
      by.split(/\s+/).forEach((id) => {
        const node = doc.getElementById(id)
        if (node) {
          parts.push(textWithout(node))
          raw.push(node.textContent || "")
        }
      })
    }
    const aria = el.getAttribute("aria-label")
    if (aria) parts.push(aria)
    return { text: clean(parts.join(" ")), raw: raw.join(" ") }
  }

  function attributeHints(el) {
    return clean(
      [el.getAttribute("name"), el.id, el.getAttribute("placeholder"), el.getAttribute("data-qa"), el.getAttribute("data-testid")]
        .filter(Boolean)
        .join(" ")
        .replace(/[_\-[\]]+/g, " ")
        .replace(/([a-z])([A-Z])/g, "$1 $2"),
    )
  }

  /** { label, description, raw } for a field made of these elements. */
  function describe(els, isGroup) {
    const first = els[0]
    const own = els.length === 1 ? ownLabel(first) : { text: "", raw: "" }
    const container = fieldContainer(els)
    const containerText = textWithout(container, isGroup)
    let label = own.text
    let raw = own.raw

    if (!label) {
      const fieldset = first.closest("fieldset")
      const legend = fieldset && fieldset.contains(container) ? null : fieldset && fieldset.querySelector("legend")
      const group = first.closest("[role='radiogroup'], [role='group']")
      const groupBy = group && group.getAttribute("aria-labelledby")
      const titled =
        (legend && legend.textContent) ||
        (groupBy && first.ownerDocument.getElementById(groupBy.split(/\s+/)[0])?.textContent) ||
        (group && group.getAttribute("aria-label")) ||
        ""
      const heading = Array.from(
        container.querySelectorAll("label, legend, [class*='label' i], [class*='title' i], [class*='question' i]"),
      ).find((n) => !n.querySelector("input, select, textarea, button") && !(n.getAttribute("for") && isGroup) && clean(n.textContent))
      label = clean(titled) || (heading ? textWithout(heading) : "") || containerText
      raw = titled || (heading ? heading.textContent : containerText)
    }

    let description = containerText
    if (label && description.startsWith(label)) description = description.slice(label.length)
    else description = description.replace(label, "")
    description = description.replace(/\b(select|choose)\s*(one|an option)?\s*\.\.\.|start typing\.*/gi, " ")
    return { label: cut(label, 300), description: cut(description, 400), raw: raw || "" }
  }

  function isRequired(els, raw) {
    return els.some((el) => el.required || el.getAttribute("aria-required") === "true") || /[*✱✱]|\brequired\b/i.test(raw)
  }

  function optionText(el) {
    if (el.labels && el.labels.length) return textWithout(el.labels[0])
    const by = el.getAttribute("aria-labelledby")
    if (by) {
      const n = el.ownerDocument.getElementById(by.split(/\s+/)[0])
      if (n) return clean(n.textContent)
    }
    return clean(el.getAttribute("aria-label") || el.textContent || el.value)
  }

  function isPlaceholderOption(option) {
    return !option.value || /^(select|choose|please|--|—)/i.test(clean(option.textContent))
  }

  function selectHasChoice(select) {
    const option = select.options[select.selectedIndex]
    return Boolean(option && !isPlaceholderOption(option))
  }

  function isChosen(el) {
    if (el.checked) return true
    if (["true", "mixed"].includes(el.getAttribute("aria-checked")) || el.getAttribute("aria-pressed") === "true") return true
    if (el.getAttribute("aria-selected") === "true") return true
    return /(^|[\s_-])(selected|active|checked|is-selected|isSelected)([\s_-]|$)/.test(el.className || "")
  }

  // ------------------------------------------------------------------ scan

  function classify(label, hints, el) {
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
    if (NOT_CANDIDATE.test(`${label} ${hints}`)) return null
    if (el.type === "email") return "email"
    if (el.type === "tel") return "phone"
    return null
  }

  /**
   * Every question on the form. Elements are tagged data-relay-id so
   * apply() finds them again.
   */
  function scan(doc) {
    doc.querySelectorAll("[data-relay-id]").forEach((el) => el.removeAttribute("data-relay-id"))
    const fields = []
    const seen = new Set()
    let n = 0
    const nextId = () => `q${(n += 1)}`
    const tag = (els, id) => els.forEach((el) => el.setAttribute("data-relay-id", id))

    const add = (field, els) => {
      if (fields.length >= MAX_FIELDS) return
      tag(els, field.id)
      els.forEach((el) => seen.add(el))
      const text = `${field.label} ${field.description}`
      field.blocked = SENSITIVE.test(field.label) ? "sensitive" : CONSENT.test(text) || field.options.slice(0, 4).some((o) => CONSENT.test(o)) ? "consent" : null
      // Gender, ethnicity, nationality...: the user's own saved answer may be
      // reused if they allowed it (never an AI answer).
      field.personal = field.blocked === "sensitive" && !NEVER_SAVE.test(field.label)
      fields.push(field)
    }

    // Radio groups (native and ARIA).
    const radioGroups = new Map()
    doc.querySelectorAll("input[type='radio']").forEach((r) => {
      if (r.disabled || !r.name) return
      const key = `n:${r.name}`
      radioGroups.set(key, (radioGroups.get(key) || []).concat(r))
    })
    doc.querySelectorAll("[role='radiogroup']").forEach((g, i) => {
      const items = Array.from(g.querySelectorAll("[role='radio']"))
      if (items.length) radioGroups.set(`a:${i}`, items)
    })
    radioGroups.forEach((radios) => {
      if (radios.every(isHidden) && radios.every((r) => !r.labels || !r.labels.length || Array.from(r.labels).every(isHidden))) return
      const d = describe(radios, true)
      add(
        {
          id: nextId(),
          kind: "radio",
          label: d.label,
          description: d.description,
          required: isRequired(radios, d.raw),
          options: radios.map(optionText).filter(Boolean),
          answered: radios.some(isChosen),
        },
        radios,
      )
    })

    // Checkboxes: a group sharing a name is a multi-choice question; a
    // single box is a consent/confirmation the user ticks.
    const boxes = new Map()
    doc.querySelectorAll("input[type='checkbox']").forEach((b) => {
      if (b.disabled) return
      const key = b.name || `solo:${boxes.size}`
      boxes.set(key, (boxes.get(key) || []).concat(b))
    })
    boxes.forEach((group) => {
      if (group.every((b) => isHidden(b) && !(b.labels && b.labels.length && !isHidden(b.labels[0])))) return
      if (group.length === 1) {
        const d = describe(group)
        add(
          {
            id: nextId(),
            kind: "checkbox",
            label: d.label,
            description: d.description,
            required: isRequired(group, d.raw),
            options: [],
            answered: group[0].checked,
          },
          group,
        )
        fields[fields.length - 1].blocked = fields[fields.length - 1].blocked || "consent"
        return
      }
      const d = describe(group, true)
      add(
        {
          id: nextId(),
          kind: "checkbox_group",
          label: d.label,
          description: d.description,
          required: isRequired(group, d.raw),
          options: group.map(optionText).filter(Boolean),
          answered: group.some((b) => b.checked),
        },
        group,
      )
    })

    // Yes/No style button groups.
    const buttonGroups = new Map()
    doc.querySelectorAll("button[type='button'], [role='button'][aria-pressed], button[aria-pressed]").forEach((b) => {
      const text = clean(b.textContent)
      if (!text || text.length > 40 || ACTION_BUTTON.test(text) || b.disabled || isHidden(b)) return
      if (b.closest("[data-relay-panel], [role='listbox'], [role='menu'], nav, header, footer")) return
      const parent = b.parentElement
      buttonGroups.set(parent, (buttonGroups.get(parent) || []).concat(b))
    })
    buttonGroups.forEach((buttons, parent) => {
      if (buttons.length < 2 || buttons.length > 8) return
      if (controlsIn(parent).some((c) => (c.getAttribute("type") || "text") !== "checkbox" && !isHidden(c))) return
      const d = describe(buttons, true)
      if (!d.label) return
      add(
        {
          id: nextId(),
          kind: "buttons",
          label: d.label,
          description: d.description,
          required: isRequired(buttons, d.raw),
          options: buttons.map((b) => clean(b.textContent)),
          answered: buttons.some(isChosen),
        },
        buttons,
      )
    })

    // Text inputs, text areas, dropdowns, type-ahead inputs, file uploads.
    doc.querySelectorAll("input, textarea, select").forEach((el) => {
      if (seen.has(el) || el.disabled) return
      const type = (el.getAttribute("type") || "").toLowerCase()
      const tagName = el.tagName
      const combobox =
        tagName === "INPUT" &&
        (el.getAttribute("role") === "combobox" || ["list", "both"].includes(el.getAttribute("aria-autocomplete")))
      if (el.readOnly && !combobox) return

      if (tagName === "INPUT" && type === "file") {
        const own = ownLabel(el)
        const d = own.text ? { label: own.text, description: "", raw: own.raw } : describe([el])
        add(
          {
            id: nextId(),
            kind: "file",
            label: d.label || "File upload",
            description: d.description,
            hints: attributeHints(el),
            required: isRequired([el], d.raw),
            options: [],
            answered: Boolean(el.files && el.files.length),
            accept: el.getAttribute("accept") || "",
          },
          [el],
        )
        return
      }
      if (tagName === "INPUT" && !TEXT_TYPES.has(type)) return
      if (isHidden(el)) return

      const d = describe([el])
      const hints = attributeHints(el)
      let kind = tagName === "SELECT" ? "select" : tagName === "TEXTAREA" ? "textarea" : combobox ? "combobox" : "text"
      const field = {
        id: nextId(),
        kind,
        inputType: tagName === "INPUT" ? type || "text" : "",
        label: d.label || clean(el.getAttribute("placeholder")) || hints,
        description: d.description,
        hints,
        required: isRequired([el], d.raw),
        options: tagName === "SELECT" ? Array.from(el.options).filter((o) => !isPlaceholderOption(o)).map((o) => clean(o.textContent)).slice(0, 80) : [],
        answered:
          tagName === "SELECT" ? selectHasChoice(el) : Boolean(el.value && el.value.trim()) || (combobox && Boolean(comboValue(el))),
        maxLength: el.maxLength > 0 ? el.maxLength : null,
      }
      field.key = classify(field.label, hints, el)
      add(field, [el])
    })

    // Keep page order (questions were collected by kind).
    const order = new Map()
    doc.querySelectorAll("[data-relay-id]").forEach((el, i) => {
      const id = el.getAttribute("data-relay-id")
      if (!order.has(id)) order.set(id, i)
    })
    fields.sort((a, b) => order.get(a.id) - order.get(b.id))

    return { form: looksLikeApplication(fields), fields: fields.map(({ hints, ...f }) => ({ ...f, hints: hints || "" })) }
  }

  function looksLikeApplication(fields) {
    const identity = new Set(fields.filter((f) => ["first_name", "last_name", "full_name", "email", "phone"].includes(f.key)).map((f) => f.key))
    const resume = fields.some((f) => f.kind === "file" && /resume|\bcv\b|curriculum/i.test(`${f.label} ${f.hints}`))
    return resume || identity.size >= 2
  }

  // -------------------------------------------------------- local answers

  function candidateValue(key, field, kit) {
    const c = kit.candidate || {}
    if (key === "cover_note") return kit.cover_note || null
    if (key === "portfolio" && !c.portfolio && c.github && /github|portfolio|website|link/i.test(`${field.label} ${field.description}`)) {
      return c.github
    }
    const value = c[key]
    return value == null || value === "" ? null : String(value)
  }

  /**
   * Split the questions: answers known without AI, and the ones to ask
   * the AI. Returns { answers: {id: {...}}, ask: [field] }.
   */
  function localPlan(fields, kit) {
    const answers = {}
    const ask = []
    for (const field of fields) {
      if (field.answered || field.kind === "file") continue
      // Personal question, and the user lets Relay reuse their own answers:
      // the server looks for one (it never asks the AI about these).
      if (field.personal && kit && kit.personal_answers) {
        ask.push(field)
        continue
      }
      if (field.blocked) {
        answers[field.id] = {
          status: "unknown",
          note: field.blocked === "sensitive" ? "Personal question: answer it yourself." : "Consent: your decision.",
        }
        continue
      }
      const value = field.key ? candidateValue(field.key, field, kit) : null
      if (value != null && field.kind === "combobox" && field.options.length) {
        const option = field.options.find((o) => optionScore(o, value) >= 2)
        if (option || field.searchable) {
          answers[field.id] = { status: "sure", choices: [option || value] }
          continue
        }
      }
      if (value != null && ["text", "textarea"].includes(field.kind)) {
        answers[field.id] = { status: "sure", value }
        continue
      }
      if (value != null && field.kind === "combobox" && !field.options.length) {
        answers[field.id] = { status: "sure", value }
        continue
      }
      if (value != null && field.kind === "select") {
        const option = field.options.find((o) => optionScore(o, value) >= 2)
        if (option) {
          answers[field.id] = { status: "sure", choices: [option] }
          continue
        }
      }
      ask.push(field)
    }
    return { answers, ask }
  }

  /** The shape the backend expects for /answers. */
  function forAI(field, prefix) {
    const type =
      field.kind === "text"
        ? ["email", "tel", "url", "number"].includes(field.inputType)
          ? field.inputType
          : "text"
        : field.kind
    return {
      id: `${prefix}${field.id}`,
      label: cut(field.label || field.hints || "Question", 400),
      description: field.description ? cut(field.description, 600) : undefined,
      type,
      options: field.options.slice(0, 80).map((o) => cut(o, 200)),
      searchable: field.kind === "combobox" ? Boolean(field.searchable) : undefined,
      required: Boolean(field.required),
      max_length: field.maxLength || undefined,
    }
  }

  // ------------------------------------------------------------- fill in

  function fire(el, type) {
    el.dispatchEvent(new (win(el).Event)(type, { bubbles: true }))
  }

  function pointerClick(el) {
    const view = win(el)
    const Mouse = view.MouseEvent
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      el.dispatchEvent(new Mouse(type, { bubbles: true, cancelable: true, view }))
    }
    el.click()
  }

  function setValue(el, value) {
    const view = win(el)
    const proto = el.tagName === "TEXTAREA" ? view.HTMLTextAreaElement.prototype : view.HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value)
    fire(el, "input")
    fire(el, "change")
    return el.value === value
  }

  function setSelect(select, wanted) {
    let best = null
    Array.from(select.options).forEach((option, index) => {
      if (option.disabled || isPlaceholderOption(option)) return
      const score = Math.max(optionScore(option.textContent, wanted), optionScore(option.value, wanted))
      if (score > (best ? best.score : 0)) best = { score, index }
    })
    if (!best) return false
    Object.getOwnPropertyDescriptor(win(select).HTMLSelectElement.prototype, "value").set.call(select, select.options[best.index].value)
    fire(select, "input")
    fire(select, "change")
    return select.selectedIndex === best.index
  }

  function pick(els, wanted, textOf) {
    let best = null
    els.forEach((el) => {
      const score = optionScore(textOf(el), wanted)
      if (score > (best ? best.score : 0)) best = { score, el }
    })
    return best && best.score >= 2 ? best.el : null
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

  // Custom dropdowns (React-Select and the like): the input sits in a
  // "control" box, the chosen value is shown in a separate element, and the
  // options exist only while the menu is open.
  function comboControl(input) {
    const control = input.closest("[class*='control']")
    if (control && control !== input && !controlsIn(control).some((c) => c !== input)) return control
    return input.parentElement || input
  }

  function comboValue(input) {
    const shown = comboControl(input).querySelector(
      "[class*='single-value'], [class*='singleValue'], [class*='multi-value'], [class*='multiValue']",
    )
    return shown ? clean(shown.textContent) : ""
  }

  function isTypeable(input) {
    return !input.readOnly && input.getAttribute("inputmode") !== "none"
  }

  const NOT_OPTIONS = /^(no options|no results( found)?|nothing found|loading\W*|searching\W*|type to search\W*|start typing\W*)$/i

  function visibleOptions(input) {
    const doc = input.ownerDocument
    const ids = [input.getAttribute("aria-controls"), input.getAttribute("aria-owns")].filter(Boolean).join(" ").split(/\s+/)
    const lists = ids.map((id) => id && doc.getElementById(id)).filter(Boolean)
    let pool = lists.flatMap((l) => Array.from(l.querySelectorAll("[role='option']")))
    if (!pool.length) {
      // Menus without ARIA roles render next to the control.
      const container = comboControl(input).parentElement
      if (container) {
        pool = Array.from(container.querySelectorAll("[role='option'], [class*='__option'], [class*='-option']")).filter(
          (o) => !o.querySelector("[role='option'], [class*='__option']"),
        )
      }
    }
    if (!pool.length && !lists.length) pool = Array.from(doc.querySelectorAll("[role='option']"))
    return pool.filter((o) => {
      const text = clean(o.textContent)
      return text && !NOT_OPTIONS.test(text) && !o.closest("select") && !isHidden(o)
    })
  }

  function key(el, name) {
    const codes = { ArrowDown: 40, Escape: 27 }
    el.dispatchEvent(
      new (win(el).KeyboardEvent)("keydown", { key: name, code: name, keyCode: codes[name], which: codes[name], bubbles: true, cancelable: true }),
    )
  }

  async function waitForOptions(input, tries) {
    for (let i = 0; i < tries; i += 1) {
      await sleep(100)
      const options = visibleOptions(input)
      if (options.length) return options
    }
    return []
  }

  async function openCombo(input) {
    input.focus()
    pointerClick(comboControl(input))
    let options = await waitForOptions(input, 5)
    if (!options.length) {
      key(input, "ArrowDown")
      options = await waitForOptions(input, 5)
    }
    return options
  }

  function closeCombo(input) {
    key(input, "Escape")
    if (input.ownerDocument.activeElement === input) input.blur()
  }

  /** Read each custom dropdown's options (opens and closes it). */
  async function loadChoices(doc, fields) {
    for (const field of fields) {
      if (field.kind !== "combobox" || field.answered || field.blocked === "consent" || field.options.length) continue
      const input = doc.querySelector(`[data-relay-id="${field.id}"]`)
      if (!input) continue
      try {
        const options = await openCombo(input)
        field.options = Array.from(new Set(options.map((o) => cut(o.textContent, 200)))).slice(0, 80)
      } catch {
        field.options = []
      }
      // Type-ahead lists may show only some options until you type.
      field.searchable = isTypeable(input)
      closeCombo(input)
      await sleep(50)
    }
    return fields
  }

  function bestOption(options, text) {
    let best = null
    options.forEach((o) => {
      const t = clean(o.textContent)
      const score = Math.max(optionScore(t, text), similarity(t, text) >= 0.6 ? 1.5 : 0)
      if (score > (best ? best.score : 0)) best = { score, o }
    })
    return best && best.score >= 1.5 ? best.o : null
  }

  async function fillCombobox(input, text) {
    let choice = bestOption(await openCombo(input), text)
    let typed = false
    if (!choice && isTypeable(input)) {
      // Search: results may come from the network.
      setValue(input, text)
      typed = true
      let last = -1
      let steady = 0
      for (let i = 0; i < 30 && !choice; i += 1) {
        await sleep(150)
        const options = visibleOptions(input)
        choice = bestOption(options, text)
        steady = options.length && options.length === last ? steady + 1 : 0
        last = options.length
        if (steady >= 4) break
      }
    }
    if (!choice) {
      if (typed) setValue(input, "")
      closeCombo(input)
      return false
    }
    if (choice.scrollIntoView) choice.scrollIntoView({ block: "nearest" })
    pointerClick(choice)
    await sleep(250)
    const done = Boolean(comboValue(input)) || Boolean(input.value && input.value.trim()) || !choice.isConnected
    if (input.ownerDocument.activeElement === input) input.blur()
    return done
  }

  function decodeBase64(base64) {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
    return bytes
  }

  function acceptsFile(accept, resume) {
    accept = (accept || "").toLowerCase()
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

  const MARKS = {
    sure: "2px solid rgba(79, 70, 229, 0.65)",
    check: "2px solid rgba(217, 119, 6, 0.85)",
    unknown: "2px dashed rgba(220, 38, 38, 0.75)",
  }

  function mark(el, status) {
    if (!el) return
    el.setAttribute("data-relay-filled", status)
    el.style.setProperty("outline", MARKS[status], "important")
    el.style.setProperty("outline-offset", "2px", "important")
  }

  function pickResumeField(files) {
    const named = files.filter((f) => /resume|\bcv\b|curriculum/i.test(`${f.label} ${f.hints}`) && !/cover/i.test(`${f.label} ${f.hints}`))
    if (named.length) return named[0]
    const others = files.filter((f) => !/cover|photo|picture|avatar|image|transcript|portfolio/i.test(`${f.label} ${f.hints}`))
    return others.length === 1 && files.length === 1 ? others[0] : null
  }

  /**
   * Fill the answers into this document.
   * answers: { id: { status: sure|check|unknown, value?, choices?, note? } }
   * Returns { filled: [], check: [], needsYou: [], resume }.
   */
  async function apply(doc, fields, answers, resume) {
    const result = { frame: (doc.location && doc.location.host) || "", filled: [], check: [], needsYou: [], resume: "not_needed" }
    const els = (id) => Array.from(doc.querySelectorAll(`[data-relay-id="${id}"]`))

    for (const field of fields) {
      if (field.kind === "file" || field.answered) continue
      const answer = answers[field.id]
      const label = cut(field.label || field.hints || "Question", 90)
      const targets = els(field.id)
      if (!targets.length) continue

      const markTarget = ["radio", "buttons", "checkbox_group"].includes(field.kind)
        ? fieldContainer(targets)
        : field.kind === "combobox"
          ? comboControl(targets[0])
          : targets[0]

      if (!answer || answer.status === "unknown") {
        if (field.required || (answer && answer.note && !field.blocked)) {
          result.needsYou.push({ label, note: answer ? answer.note || "" : "", required: Boolean(field.required) })
          mark(markTarget, "unknown")
        }
        continue
      }

      let ok = false
      try {
        const choices = answer.choices && answer.choices.length ? answer.choices : answer.value ? [answer.value] : []
        if (field.kind === "radio") {
          const el = pick(targets, choices[0], optionText)
          if (el) {
            pointerClick(el)
            if (el.type === "radio") fire(el, "change")
            ok = isChosen(el) || el.checked
          }
        } else if (field.kind === "buttons") {
          const el = pick(targets, choices[0], (b) => b.textContent)
          if (el) {
            pointerClick(el)
            ok = true
          }
        } else if (field.kind === "checkbox_group") {
          for (const choice of choices) {
            const el = pick(targets, choice, optionText)
            if (el && !el.checked) {
              pointerClick(el)
              ok = el.checked || ok
            }
          }
        } else if (field.kind === "select") {
          ok = setSelect(targets[0], choices[0])
        } else if (field.kind === "combobox") {
          ok = await fillCombobox(targets[0], choices[0])
        } else {
          let value = String(answer.value || "")
          const el = targets[0]
          if (el.maxLength > 0 && value.length > el.maxLength) {
            result.needsYou.push({ label, note: `Answer is longer than the ${el.maxLength}-character limit.`, required: Boolean(field.required) })
            continue
          }
          if (el.type === "number") {
            const number = Number.parseFloat(value)
            if (Number.isNaN(number)) continue
            value = String(Math.floor(number))
          }
          ok = setValue(el, value)
        }
      } catch (error) {
        ok = false
      }

      if (ok) {
        // What Relay put here: on submit, only answers the user typed or
        // changed are learned.
        targets[0].setAttribute("data-relay-set", signature(readValue(field, targets)))
        mark(markTarget, answer.status === "check" ? "check" : "sure")
        result.filled.push(label)
        if (answer.status === "check") result.check.push({ label, note: answer.note || "" })
      } else {
        mark(markTarget, "unknown")
        result.needsYou.push({ label, note: answer.note || "Couldn't select an answer here.", required: Boolean(field.required) })
      }
    }

    // Resume
    const files = fields.filter((f) => f.kind === "file")
    const target = pickResumeField(files)
    if (target) {
      const input = els(target.id)[0]
      if (input && input.files && input.files.length) result.resume = "already_attached"
      else if (!resume) result.resume = "unavailable"
      else if (!acceptsFile(target.accept, resume)) result.resume = "wrong_type"
      else result.resume = input && attachFile(input, resume) ? "attached" : "failed"
      if (result.resume === "attached") mark(input.closest("label, div") || input, "sure")
      if (["unavailable", "wrong_type", "failed"].includes(result.resume)) {
        result.needsYou.push({ label: cut(target.label || "Resume", 90), note: "Attach your resume yourself.", required: true })
      }
    } else if (files.some((f) => f.required)) {
      result.resume = "no_match"
    }
    for (const f of files) {
      if (f !== target && f.required && !f.answered) result.needsYou.push({ label: cut(f.label, 90), note: "File upload.", required: true })
    }
    return result
  }

  // ------------------------------------------- learning the user's answers

  /** The field's current answer: { value } or { choices }, or null if empty. */
  function readValue(field, els) {
    const el = els[0]
    if (!el) return null
    if (field.kind === "text" || field.kind === "textarea") {
      const v = String(el.value || "").trim()
      return v ? { value: v } : null
    }
    if (field.kind === "combobox") {
      const v = comboValue(el) || String(el.value || "").trim()
      return v ? { value: v } : null
    }
    if (field.kind === "select") {
      const option = el.options[el.selectedIndex]
      return option && !isPlaceholderOption(option) ? { choices: [clean(option.textContent)] } : null
    }
    if (field.kind === "radio" || field.kind === "buttons") {
      const chosen = els.find(isChosen)
      return chosen ? { choices: [field.kind === "radio" ? optionText(chosen) : clean(chosen.textContent)] } : null
    }
    if (field.kind === "checkbox_group") {
      const chosen = els.filter((e) => e.checked)
      return chosen.length ? { choices: chosen.map(optionText) } : null
    }
    return null
  }

  const signature = (value) => (value ? JSON.stringify(value) : "")

  // Filled from the resume: nothing to learn.
  const PROFILE_KEYS = new Set([
    "first_name", "last_name", "full_name", "email", "phone", "linkedin", "github",
    "portfolio", "country", "location", "current_title", "cover_note",
  ])

  /**
   * Questions the user answered themselves (or changed) on this form.
   * Personal questions only with { personal: true } (the user opted in).
   * Never: ID numbers, legal or consent questions, resume details, files,
   * single tick boxes.
   */
  function captureAnswers(doc, options = {}) {
    const { fields } = scan(doc)
    const items = []
    for (const field of fields) {
      if (field.kind === "file" || field.kind === "checkbox" || PROFILE_KEYS.has(field.key)) continue
      if (field.blocked && !(field.personal && options.personal)) continue
      if (!field.label || field.label.length < 3) continue
      const els = Array.from(doc.querySelectorAll(`[data-relay-id="${field.id}"]`))
      const now = readValue(field, els)
      if (!now) continue
      if (els[0].getAttribute("data-relay-set") === signature(now)) continue
      const item = { label: cut(field.label, 400), type: forAI(field, "").type }
      // A picked dropdown value can show up as the "description": skip it.
      const answerText = now.choices ? now.choices.join(" ") : String(now.value)
      if (field.description && !field.description.includes(answerText)) item.description = cut(field.description, 600)
      if (now.choices) item.choices = now.choices.slice(0, 20).map((c) => cut(c, 200))
      else item.value = String(now.value).slice(0, 5000)
      if (field.personal) item.personal = true
      items.push(item)
      if (items.length >= 80) break
    }
    return items
  }

  const SUBMIT_TEXT = /\b(submit|send)\b|^apply( now)?$|submit application/i

  /**
   * When the user presses the form's Submit button, send what they typed.
   * Only real clicks count (the page's own scripts can't trigger it).
   */
  function watchSubmit(doc, send, options = {}) {
    const root = doc.documentElement
    if (!root || root.hasAttribute("data-relay-watch")) return
    root.setAttribute("data-relay-watch", "")
    let last = 0
    const capture = () => {
      if (Date.now() - last < 3000) return
      last = Date.now()
      let items = []
      try {
        items = captureAnswers(doc, options)
      } catch {
        return
      }
      if (items.length) send(items)
    }
    // Not the "submit" event: it is trusted even when a page script clicks
    // the button. A real click, or Enter in a form field, is the user's.
    doc.addEventListener(
      "keydown",
      (event) => {
        const target = event.target
        if (event.isTrusted && event.key === "Enter" && target && target.tagName === "INPUT" && target.form) capture()
      },
      true,
    )
    doc.addEventListener(
      "click",
      (event) => {
        if (!event.isTrusted || !event.target || !event.target.closest) return
        const button = event.target.closest("button, input[type='submit'], [role='button']")
        if (!button) return
        const text = clean(button.textContent || button.value || button.getAttribute("aria-label"))
        if (button.type === "submit" || SUBMIT_TEXT.test(text)) capture()
      },
      true,
    )
  }

  // ------------------------------------------------- applications by email

  function decodeCloudflare(hex) {
    try {
      const key = parseInt(hex.slice(0, 2), 16)
      let out = ""
      for (let i = 2; i < hex.length; i += 2) out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key)
      return out
    } catch {
      return ""
    }
  }

  const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

  /** "Apply by emailing x@y" instructions visible on the page. */
  function findApplyEmail(doc) {
    const found = []
    const add = (email, context) => {
      email = String(email || "").trim().toLowerCase()
      if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email) || found.some((f) => f.email === email)) return
      found.push({ email, context: cut(context, 300) })
    }
    doc.querySelectorAll("a[href^='mailto:']").forEach((a) => {
      if (!isHidden(a)) add(decodeURIComponent(a.getAttribute("href").slice(7).split("?")[0]), a.closest("p, div, li")?.textContent || a.textContent)
    })
    doc.querySelectorAll("[data-cfemail]").forEach((n) => add(decodeCloudflare(n.getAttribute("data-cfemail")), n.closest("p, div, li")?.textContent || ""))
    doc.querySelectorAll("a[href*='/cdn-cgi/l/email-protection#']").forEach((a) =>
      add(decodeCloudflare(a.getAttribute("href").split("#")[1] || ""), a.closest("p, div, li")?.textContent || ""),
    )
    // Plain addresses count only when their own paragraph is about applying.
    if (doc.body) {
      const walker = doc.createTreeWalker(doc.body, 4)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement
        if (!parent || parent.closest("script, style, noscript") || !EMAIL.test(node.nodeValue)) continue
        EMAIL.lastIndex = 0
        const block = parent.closest("p, li, td, dd, blockquote, section, article, div") || parent
        const context = clean(block.textContent).slice(0, 600)
        if (!/\b(apply|applying|application|applications|resume|cv|candidates?)\b/i.test(context)) continue
        for (const match of node.nodeValue.matchAll(EMAIL)) add(match[0], context)
      }
      EMAIL.lastIndex = 0
    }
    const text = doc.body ? doc.body.textContent || "" : ""
    const subject =
      /(?:subject|title)(?: line)?[^\[\n]{0,30}\[([^\]]{3,150})\]/i.exec(text) || /(?:subject|title)(?: line)?\s*[:"“]\s*([^"”\n]{3,150})/i.exec(text)
    return { emails: found.slice(0, 5), subject: subject ? clean(subject[1]) : null }
  }

  // ------------------------------------------------- one-call convenience

  /** scan + local answers + extra answers + apply (tests, popup-less use). */
  async function fillDocument(doc, kit, resume, extraAnswers) {
    const { form, fields } = scan(doc)
    if (!form) return { form: false, filled: [], check: [], needsYou: [], resume: "not_needed" }
    await loadChoices(doc, fields)
    const { answers } = localPlan(fields, kit)
    const result = await apply(doc, fields, { ...(extraAnswers || {}), ...answers }, resume)
    return { form: true, ...result }
  }

  const api = { scan, loadChoices, localPlan, captureAnswers, watchSubmit, forAI, apply, findApplyEmail, fillDocument, _internal: { similarity, classify, decodeCloudflare } }
  root.RelayFill = api
  if (typeof module !== "undefined" && module.exports) module.exports = api
})(typeof globalThis !== "undefined" ? globalThis : this)
