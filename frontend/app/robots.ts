import type { MetadataRoute } from "next"

export default function robots(): MetadataRoute.Robots {
  // Alpha: keep the whole site out of search engines until launch.
  if (process.env.NEXT_PUBLIC_ALLOW_INDEXING !== "true") {
    return { rules: { userAgent: "*", disallow: "/" } }
  }
  return { rules: { userAgent: "*", allow: "/", disallow: ["/api/", "/dashboard"] } }
}
