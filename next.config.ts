import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  distDir: process.env.TRAINING_LOG_NEXT_DIST_DIR || ".next",
  // The MCP tool `get_plan_format` reads this file at runtime; Vercel deploys
  // only traced files, and docs/ is not traced on its own.
  outputFileTracingIncludes: {
    "/api/mcp": ["./docs/PLAN-FORMAT.md"],
  },
  // The OAuth consent screen grants access in one click, so no other site may frame it.
  headers: async () => [
    {
      source: "/oauth/consent",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      ],
    },
  ],
};

export default nextConfig;
