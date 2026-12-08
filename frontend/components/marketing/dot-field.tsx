"use client"

import { useEffect, useRef } from "react"
import { cn } from "@/lib/utils"

type Variant = "wave" | "sphere"

/**
 * Canvas dot art for dark sections. "wave" is a receding sheet of dots,
 * "sphere" a slowly turning globe. Pauses off-screen, respects reduced motion.
 */
export function DotField({ variant = "wave", className }: { variant?: Variant; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    const ctx = canvas.getContext("2d")
    if (!ctx) return

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    let width = 0
    let height = 0
    let frame = 0
    let visible = true
    const start = performance.now()

    const resize = () => {
      const rect = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      width = rect.width
      height = rect.height
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }

    // Fibonacci sphere points.
    const spherePoints: [number, number, number][] = []
    if (variant === "sphere") {
      const n = 900
      const golden = Math.PI * (3 - Math.sqrt(5))
      for (let i = 0; i < n; i++) {
        const y = 1 - (i / (n - 1)) * 2
        const r = Math.sqrt(1 - y * y)
        const theta = golden * i
        spherePoints.push([Math.cos(theta) * r, y, Math.sin(theta) * r])
      }
    }

    const drawWave = (t: number) => {
      const cols = width < 640 ? 56 : 96
      const rows = 34
      const horizon = height * 0.2
      const focal = Math.max(width, 520) * 0.6
      for (let j = rows - 1; j >= 0; j--) {
        const z = 1.4 + j * 0.42
        for (let i = 0; i < cols; i++) {
          const u = i / (cols - 1) - 0.5
          const x = u * 26
          const swell =
            Math.sin(u * 7 + t * 0.55 + j * 0.16) * 0.9 +
            Math.cos(j * 0.32 - t * 0.4 + u * 3) * 0.7
          // A soft valley through the middle of the sheet.
          const valley = -2.2 * Math.exp(-(u * u) / 0.02) * (1 - j / rows)
          const y = 3.2 + swell * 0.55 + valley
          const sx = width / 2 + (x / z) * focal * 0.18
          const sy = horizon + (y / z) * focal * 0.42
          if (sx < -4 || sx > width + 4 || sy > height + 4) continue
          const depth = 1 - j / rows
          const size = Math.max(0.45, 1.9 * depth)
          const glow = 0.5 + 0.5 * Math.sin(u * 9 - t * 0.8 + j * 0.25)
          const alpha = (0.12 + 0.62 * depth) * (0.55 + 0.45 * glow)
          ctx.fillStyle = `rgba(${170 + 60 * glow}, ${195 + 40 * glow}, 255, ${alpha})`
          ctx.beginPath()
          ctx.arc(sx, sy, size, 0, Math.PI * 2)
          ctx.fill()
        }
      }
    }

    const drawSphere = (t: number) => {
      const radius = Math.min(width, height) * 0.42
      const cx = width / 2
      const cy = height / 2
      const a = t * 0.12
      const tilt = 0.38
      const cosA = Math.cos(a)
      const sinA = Math.sin(a)
      const cosT = Math.cos(tilt)
      const sinT = Math.sin(tilt)
      for (const [px, py, pz] of spherePoints) {
        const x = px * cosA + pz * sinA
        const z0 = -px * sinA + pz * cosA
        const y = py * cosT - z0 * sinT
        const z = py * sinT + z0 * cosT
        const front = (z + 1) / 2
        const band = Math.abs(Math.sin(py * 6 + t * 0.4))
        const alpha = 0.08 + 0.7 * front * (0.45 + 0.55 * band)
        ctx.fillStyle = `rgba(190, 210, 255, ${alpha})`
        ctx.beginPath()
        ctx.arc(cx + x * radius, cy + y * radius, 0.5 + 1.4 * front, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const render = (now: number) => {
      const t = (now - start) / 1000
      ctx.clearRect(0, 0, width, height)
      if (variant === "wave") drawWave(t)
      else drawSphere(t)
      if (!reduced && visible) frame = requestAnimationFrame(render)
    }

    resize()
    render(performance.now())

    const ro = new ResizeObserver(() => {
      resize()
      if (reduced || !visible) render(performance.now())
    })
    ro.observe(canvas)

    const io = new IntersectionObserver(([entry]) => {
      const was = visible
      visible = entry.isIntersecting && !document.hidden
      if (visible && !was && !reduced) frame = requestAnimationFrame(render)
    })
    io.observe(canvas)

    return () => {
      cancelAnimationFrame(frame)
      ro.disconnect()
      io.disconnect()
    }
  }, [variant])

  return <canvas ref={ref} aria-hidden className={cn("block size-full", className)} />
}
