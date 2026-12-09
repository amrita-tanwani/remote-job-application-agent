"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useState } from "react"
import { useQueryClient } from "@tanstack/react-query"
import {
  Activity,
  BriefcaseBusiness,
  ChevronsUpDown,
  FileText,
  Inbox,
  LayoutGrid,
  LogOut,
  Menu,
  Play,
  Settings,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react"

import { Logo } from "@/components/logo"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet"
import { authRequest } from "@/lib/api"
import { useApprovals, useMe } from "@/lib/queries"
import { cn } from "@/lib/utils"

const groups = [
  {
    label: "Workspace",
    items: [
      { href: "/dashboard", label: "Overview", icon: LayoutGrid },
      { href: "/matches", label: "Matches", icon: Sparkles },
      { href: "/approvals", label: "Approvals", icon: Inbox, badge: "approvals" as const },
      { href: "/applications", label: "Applications", icon: BriefcaseBusiness },
    ],
  },
  {
    label: "Agent",
    items: [
      { href: "/runs", label: "Job searches", icon: Play },
      { href: "/activity", label: "Audit log", icon: Activity },
    ],
  },
  {
    label: "Profile",
    items: [
      { href: "/resume", label: "Resume", icon: FileText },
      { href: "/preferences", label: "Preferences", icon: SlidersHorizontal },
    ],
  },
]

function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname()
  const pending = useApprovals("pending").data?.approvals.length ?? 0

  return (
    <nav className="flex flex-col gap-6" aria-label="App">
      {groups.map((group) => (
        <div key={group.label}>
          <p className="eyebrow px-2.5 text-[10px]">{group.label}</p>
          <ul className="mt-2 space-y-0.5">
            {group.items.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`)
              const Icon = item.icon
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex h-8 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] transition-colors",
                      active
                        ? "bg-muted font-medium text-foreground"
                        : "text-foreground/65 hover:bg-muted/70 hover:text-foreground",
                    )}
                  >
                    <Icon className={cn("size-4", active ? "text-foreground" : "text-foreground/45")} />
                    {item.label}
                    {item.badge === "approvals" && pending > 0 && (
                      <span className="ml-auto rounded-[4px] bg-ink px-1.5 font-mono text-[10.5px] leading-[18px] text-white">
                        {pending}
                      </span>
                    )}
                  </Link>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </nav>
  )
}

function UserMenu() {
  const { data: me } = useMe()
  const router = useRouter()
  const qc = useQueryClient()

  const signOut = async () => {
    await authRequest("logout").catch(() => undefined)
    qc.clear()
    router.replace("/login")
    router.refresh()
  }

  const initial = me?.email?.[0]?.toUpperCase() ?? "·"

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button className="flex w-full items-center gap-2.5 rounded-md p-2 text-left transition-colors hover:bg-muted" />
        }
      >
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink font-mono text-xs text-white">
          {initial}
        </span>
        <span className="min-w-0 flex-1 truncate text-[13px]">{me?.email ?? "Account"}</span>
        <ChevronsUpDown className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-56">
        {/* Base UI: a menu label must sit inside a group. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">{me?.email ?? "Account"}</DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem render={<Link href="/settings" />}>
            <Settings /> Settings
          </DropdownMenuItem>
          <DropdownMenuItem onClick={signOut}>
            <LogOut /> Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function AppSidebar() {
  return (
    <aside className="sticky top-0 hidden h-svh w-[248px] shrink-0 flex-col border-r border-border bg-sidebar lg:flex">
      <div className="flex h-14 items-center px-4">
        <Logo href="/dashboard" showStage />
      </div>
      <div className="flex-1 overflow-y-auto px-2 py-4">
        <NavLinks />
      </div>
      <div className="border-t border-border p-2">
        <UserMenu />
      </div>
    </aside>
  )
}

export function MobileNav() {
  const [open, setOpen] = useState(false)
  return (
    <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-border bg-card/90 px-4 backdrop-blur lg:hidden">
      <Logo href="/dashboard" />
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger render={<Button variant="ghost" size="icon" aria-label="Open menu" />}>
          <Menu />
        </SheetTrigger>
        <SheetContent side="left" className="flex w-[280px] flex-col p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <div className="flex h-14 items-center px-4">
            <Logo href="/dashboard" showStage />
          </div>
          <div className="flex-1 overflow-y-auto px-2 py-4">
            <NavLinks onNavigate={() => setOpen(false)} />
          </div>
          <div className="border-t border-border p-2">
            <UserMenu />
          </div>
        </SheetContent>
      </Sheet>
    </div>
  )
}
