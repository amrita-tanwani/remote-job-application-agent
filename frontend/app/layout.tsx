import type { Metadata, Viewport } from "next"
import { Geist, Geist_Mono } from "next/font/google"

import { brand } from "@/lib/brand"
import { Providers } from "./providers"
import "./globals.css"

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] })
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] })

// Alpha builds stay out of search engines; set NEXT_PUBLIC_ALLOW_INDEXING=true for launch.
const allowIndexing = process.env.NEXT_PUBLIC_ALLOW_INDEXING === "true"

export const metadata: Metadata = {
  title: { default: `${brand.name} — ${brand.tagline}`, template: `%s · ${brand.name}` },
  description: brand.description,
  applicationName: brand.name,
  robots: allowIndexing ? undefined : { index: false, follow: false },
}

export const viewport: Viewport = {
  themeColor: "#070b16",
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col">
        <Providers>{children}</Providers>
      </body>
    </html>
  )
}
