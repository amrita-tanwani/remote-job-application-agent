import { Suspense } from "react"

import { AppSidebar, MobileNav } from "@/components/app/app-sidebar"

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-svh flex-1 bg-mist">
      <Suspense
        fallback={<div className="hidden w-[248px] shrink-0 border-r border-border bg-sidebar lg:block" />}
      >
        <AppSidebar />
      </Suspense>
      <div className="flex min-w-0 flex-1 flex-col">
        <Suspense fallback={<div className="h-14 border-b border-border bg-card lg:hidden" />}>
          <MobileNav />
        </Suspense>
        <main className="mx-auto w-full max-w-[1120px] flex-1 px-5 py-8 md:px-10 md:py-12">
          {children}
        </main>
      </div>
    </div>
  )
}
