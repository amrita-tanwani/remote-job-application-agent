"use client"

import { SENIORITY } from "@/components/app/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const ANY = "any"
const items = [{ value: ANY, label: "Any seniority" }, ...SENIORITY]

export function SenioritySelect({
  id,
  value,
  onChange,
}: {
  id?: string
  value: string | null
  onChange: (value: string | null) => void
}) {
  return (
    <Select
      items={items}
      value={value ?? ANY}
      onValueChange={(v) => onChange(!v || v === ANY ? null : (v as string))}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
