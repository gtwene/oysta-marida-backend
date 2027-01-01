import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  transpilePackages: ["@oysta/shared", "@oysta/ui"],
  async redirects() {
    return [
      { source: "/tablet", destination: "/ops", permanent: true },
      { source: "/tablet/pin", destination: "/login", permanent: true },
      { source: "/tablet/:path*", destination: "/ops/:path*", permanent: true },
    ];
  },
};

export default nextConfig;
