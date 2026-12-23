import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Gestelit",
    short_name: "Gestelit",
    lang: "he",
    dir: "rtl",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#582482",
    icons: [
      { src: "/brand/gestelit-logo.png", sizes: "90x90", type: "image/png" },
    ],
  };
}
