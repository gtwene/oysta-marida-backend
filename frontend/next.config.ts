import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@oysta/shared", "@oysta/ui"],
};

export default nextConfig;
