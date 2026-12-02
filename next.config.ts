import type { NextConfig } from "next";

// The Raspberry Pi build (.github/workflows/build-pi.yml) ships a self-contained
// server, and browsers load card images straight from Scryfall so the Pi never
// has to resize them. Local development is unaffected.
const piBuild = process.env.VEXING_BAUBLE_PI_BUILD === "1";

const nextConfig: NextConfig = {
  output: piBuild ? "standalone" : undefined,
  images: {
    unoptimized: piBuild,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "cards.scryfall.io",
      },
    ],
  },
  experimental: {
    agentFeedback: true,
    // Pages visited before come from the browser's router cache for an hour
    // instead of being rendered again with the whole collection (6 MB) on
    // every page change. They check the collection's data version when shown
    // and reload only if it changed (PERFORMANCE.md, P3). A page that failed
    // (backend restarting) may come back from the cache as well; its error
    // page (app/error.tsx) asks the server again.
    staleTimes: {
      dynamic: 3600,
    },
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
