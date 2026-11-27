import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cards.scryfall.io",
      },
    ],
  },
  experimental: {
    agentFeedback: true,
  },
  // Binders became locations (AP 2.1); old bookmarks keep working.
  async redirects() {
    return [
      {
        source: "/binders/:locationId",
        destination: "/locations/:locationId",
        permanent: true,
      },
    ];
  },
  cacheComponents: true,
  partialPrefetching: true,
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
