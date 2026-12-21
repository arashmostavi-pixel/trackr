import type { NextConfig } from "next";

const config: NextConfig = {
  transpilePackages: ["@trackr/db", "@trackr/domain", "@trackr/importer"],
  serverExternalPackages: ["pg", "exceljs", "xlsx"],
  poweredByHeader: false,
  agentRules: false,
  experimental: {
    serverActions: { bodySizeLimit: "16mb" },
    // Keep visited tabs in the browser for 30 s, so going back to one is instant. Any save
    // (server action with revalidatePath) clears this cache, so edits always show at once.
    staleTimes: { dynamic: 30, static: 300 },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
        ],
      },
    ];
  },
};

export default config;
