"use client"

import { useId, useState } from "react"

import { Input } from "@/components/ui/input"
import { optionsFor, type StandardKey } from "@/lib/standard-answers"
import { cn } from "@/lib/utils"

const OTHER = "__other__"

/**
 * Pick a ready-made answer or write your own ("Other"). Choices are radio
 * buttons; the time-zone list, being long, is a dropdown.
 */
export function StandardAnswerPicker({
  answerKey,
  value,
  onChange,
  location,
  label,
  invalid,
}: {
  answerKey: StandardKey
  value: string
  onChange: (value: string) => void
  location?: string | null
  label: string
  invalid?: boolean
}) {
  const id = useId()
  const options = optionsFor(answerKey, location)
  const matched = options.includes(value)
  // "Other" stays open while the user types, even if the text is empty.
  const [otherOpen, setOtherOpen] = useState(() => Boolean(value) && !matched)
  const showOther = otherOpen || (Boolean(value) && !matched)
  const selected = showOther ? OTHER : matched ? value : ""

  const choose = (next: string) => {
    if (next === OTHER) {
      setOtherOpen(true)
      if (matched) onChange("")
      return
    }
    setOtherOpen(false)
    onChange(next)
  }

  return (
    <div className="space-y-2.5">
      {answerKey === "location_timezone" ? (
        <select
          aria-label={label}
          value={selected}
          onChange={(e) => choose(e.target.value)}
          aria-invalid={invalid || undefined}
          className={cn(
            "h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30",
            invalid && "border-[#e3c587] bg-[#fffdf8]",
          )}
        >
          <option value="" disabled>
            Choose your time zone…
          </option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
          <option value={OTHER}>Other (write my own)</option>
        </select>
      ) : (
        <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
          {[...options, OTHER].map((option) => {
            const checked = selected === option
            return (
              <label
                key={option}
                className={cn(
                  "cursor-pointer rounded-full border px-3 py-1.5 text-[13px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring/30",
                  checked
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-card hover:border-foreground/30",
                  invalid && !checked && "border-[#e3c587]",
                )}
              >
                <input
                  type="radio"
                  name={id}
                  value={option}
                  checked={checked}
                  onChange={() => choose(option)}
                  className="sr-only"
                />
                {option === OTHER ? "Other" : option}
              </label>
            )
          })}
        </div>
      )}
      {showOther && (
        <Input
          aria-label={`${label}: your own answer`}
          value={value}
          maxLength={500}
          autoFocus={otherOpen && !value}
          placeholder="Write your own answer"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  )
}
