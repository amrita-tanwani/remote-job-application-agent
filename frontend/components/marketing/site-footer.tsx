import Link from "next/link"

import { LogoMark } from "@/components/logo"
import { StatusLine } from "@/components/marketing/status-line"
import { brand } from "@/lib/brand"

const columns = [
  {
    title: "Product",
    links: [
      { href: "/#how-it-works", label: "How it works" },
      { href: "/#safeguards", label: "Safeguards" },
      { href: "/#sources", label: "Job sources" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/register", label: "Create account" },
      { href: "/login", label: "Sign in" },
      { href: "/dashboard", label: "Dashboard" },
    ],
  },
  {
    title: "Your data",
    links: [
      { href: "/activity", label: "Audit log" },
      { href: "/settings", label: "Export & delete" },
      { href: "/privacy", label: "Privacy policy" },
    ],
  },
]

export function SiteFooter() {
  return (
    <footer className="border-t border-border bg-mist">
      <div className="mx-auto max-w-[1240px] px-5 pt-16 md:px-8">
        <div className="grid gap-12 md:grid-cols-[1.4fr_repeat(3,1fr)]">
          <div className="max-w-xs">
            <div className="flex items-center gap-2">
              <LogoMark />
              <span className="font-medium tracking-[-0.02em]">{brand.name}</span>
            </div>
            <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{brand.tagline}</p>
          </div>
          {columns.map((col) => (
            <div key={col.title}>
              <p className="eyebrow">{col.title}</p>
              <ul className="mt-4 space-y-2.5">
                {col.links.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="font-mono text-[13px] text-foreground/75 transition-colors hover:text-foreground"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <div aria-hidden className="mt-20 overflow-hidden text-[22vw] select-none md:text-[17rem]">
          <p className="outline-text h-[0.74em] text-center leading-[0.95] font-medium tracking-[-0.06em]">
            {brand.name.toLowerCase()}
          </p>
        </div>
      </div>
      <div className="border-t border-border">
        <div className="mx-auto flex max-w-[1240px] flex-col gap-3 px-5 py-5 text-muted-foreground sm:flex-row sm:items-center sm:justify-between md:px-8">
          <StatusLine />
          <span className="font-mono text-[11px] tracking-[0.04em] uppercase">
            {brand.name} · {brand.stage} build
          </span>
        </div>
      </div>
    </footer>
  )
}
