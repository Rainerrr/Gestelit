import type { NextConfig } from "next";
import { nextRedirects } from "./lib/nav/redirects";

const nextConfig: NextConfig = {
  output: "standalone",
  // Sales rebuild (spec 2026-12-09 §2.3): old sales URLs land on their new homes. Temporary (307) for this
  // release; switch to permanent next release. Next passes the query string through (e.g. ?bucket=).
  async redirects() {
    return [
      { source: "/sales/dashboard", destination: "/sales", permanent: false },
      { source: "/sales/portfolio", destination: "/sales/clients?view=mine", permanent: false },
      { source: "/sales/dormant", destination: "/sales/clients?view=dormant", permanent: false },
      {
        source: "/sales/business",
        has: [{ type: "query", key: "kind", value: "(?<kind>invoices|ranking)" }],
        destination: "/sales/team#ranking",
        permanent: false,
      },
      { source: "/sales/business", destination: "/sales/jobs?due=week", permanent: false },
      { source: "/sales/calendar", destination: "/sales/settings#calendar", permanent: false },
      // Admin rebuild (admin spec §2.4, sweep S): every retired admin URL, from the one list in lib/nav/redirects.ts.
      ...nextRedirects(),
    ];
  },
};

export default nextConfig;
