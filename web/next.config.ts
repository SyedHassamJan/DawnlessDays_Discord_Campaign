import type { NextConfig } from "next";

// Static export: the Cloudflare Worker serves web/out and handles /api, /auth and /ws itself.
const config: NextConfig = {
  output: "export",
  transpilePackages: ["@tdd/rules"],
  images: { unoptimized: true },
};
export default config;
