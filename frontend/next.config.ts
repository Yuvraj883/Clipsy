import type { NextConfig } from "next";

// Hosts from ALLOWED_HOSTS (e.g. *.trycloudflare.com) may also load dev-only assets.
const allowedDevOrigins = (process.env.ALLOWED_HOSTS || "")
  .split(",")
  .map((entry) => entry.trim())
  .filter(Boolean)

const backendUrl = (process.env.BACKEND_URL || "http://127.0.0.1:8000").replace(/\/$/, "")

const nextConfig: NextConfig = {
  allowedDevOrigins,
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${backendUrl}/api/:path*`,
      },
    ]
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
