import type { NextConfig } from "next";

// Cache Components (on by default in the Next.js 16 template) is deliberately off:
// clinical data is per-user and request-time. See docs/ARCHITECTURE.md.
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Room for one scan picture; the limits themselves are in modules/images/policy.ts.
  experimental: { serverActions: { bodySizeLimit: "3mb" } },
  // DATABASE_URL names this file (sslrootcert), so the build cannot see that it is needed.
  // Hosts that ship only traced files, such as Vercel, would leave it out.
  outputFileTracingIncludes: { "/**": ["./certs/*.crt"] },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // Browsers ignore this over plain HTTP, so local use is unaffected. The policy for
          // scripts and other content is set per request in src/proxy.ts.
          { key: "Strict-Transport-Security", value: "max-age=31536000" },
        ],
      },
    ];
  },
};

export default nextConfig;
