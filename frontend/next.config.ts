import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // public/fixtures/ files are served by Next.js's static file handling and
  // are also readable at runtime via fs.readFileSync(path.join(process.cwd(),
  // "public", "fixtures", filename)) inside Route Handlers on Vercel
  // (Root Directory = frontend, so process.cwd() === /var/task/frontend).
  //
  // No additional outputFileTracingIncludes is required: Next.js's Vercel
  // adapter bundles public/ automatically.
};

export default nextConfig;
