import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  outputFileTracingIncludes: { "/api/misfit/download": ["./downloads/MisfitSetup.exe"] },
  experimental: {
    // Prevent Next.js from blocking headless host startups with interactive upgrade prompts.
    // scripts/bootstrap.mjs handles non-interactive Next.js patch upgrades automatically.
    agentUpgrade: false,
  },
  turbopack: {
    // Yarn v1 hoists Next.js to the monorepo root on Novonode.
    // Explicitly include that root so Turbopack can resolve next/package.json
    // and the shared BOM workspaces during production builds.
    root: path.resolve(process.cwd(), "../.."),
  },
  // No other site may show these pages inside its own, where it could trick someone into clicking a button they cannot see.
  // Browsers also keep to the declared file type, tell other sites only our address, and stay on https once they used it.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Strict-Transport-Security", value: "max-age=15552000" },
        ],
      },
    ];
  },
  // Retired sections: send old bookmarks home instead of a 404.
  async redirects() {
    return ["/dashboard/minecraft", "/dashboard/clash", "/dashboard/admin/permission-presets"].flatMap((source) => [
      { source, destination: "/dashboard", permanent: false },
      { source: `${source}/:path*`, destination: "/dashboard", permanent: false },
    ]);
  },
};

export default nextConfig;
