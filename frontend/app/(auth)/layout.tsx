import { Logo } from "@/components/logo"
import { DotField } from "@/components/marketing/dot-field"
import { brand } from "@/lib/brand"

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-svh flex-1 lg:grid-cols-[1fr_1.05fr]">
      <aside className="relative hidden flex-col overflow-hidden bg-ink p-10 text-white lg:flex">
        <div className="ink-grid pointer-events-none absolute inset-0 opacity-50" />
        <Logo className="relative" showStage />
        <div className="pointer-events-none relative -mx-10 my-6 min-h-[220px] flex-1">
          <DotField variant="wave" />
        </div>
        <div className="relative">
          <p className="display max-w-md text-[40px] leading-[1.08]">
            Nothing is sent until <span className="text-white/45">you approve it.</span>
          </p>
          <ul className="mt-8 space-y-2.5 font-mono text-[12px] tracking-[0.03em] text-white/55 uppercase">
            <li>01 · Upload a resume</li>
            <li>02 · Agents rank remote roles</li>
            <li>03 · Review every draft</li>
          </ul>
          <p className="mt-10 font-mono text-[11px] tracking-[0.04em] text-white/35 uppercase">
            {brand.name} · {brand.stage}
          </p>
        </div>
      </aside>
      <main className="flex flex-col bg-card">
        <div className="p-6 lg:hidden">
          <Logo showStage />
        </div>
        <div className="flex flex-1 items-center justify-center px-6 pb-16 lg:pb-0">
          <div className="w-full max-w-[380px]">{children}</div>
        </div>
      </main>
    </div>
  )
}
