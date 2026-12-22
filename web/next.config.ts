import type { NextConfig } from "next";

// In development the UI (port 3000) forwards /api to the Express server (port 4000).
// In production Express is the front door and proxies page requests to Next, so this is unused.
const apiUrl = process.env.API_URL || "http://localhost:4000";

const nextConfig: NextConfig = {
  output: "standalone",
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
