import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // cacheComponents and partialPrefetching are incompatible with
  // `export const runtime = "nodejs"` in Route Handlers.
};

export default nextConfig;
