import type { Config } from "tailwindcss";
import defaultTheme from "tailwindcss/defaultTheme";
import animatePlugin from "tailwindcss-animate";
import plugin from "tailwindcss/plugin";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./pages/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
    "./app/**/*.{ts,tsx}",
    "./src/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
    // Providers render UI too (reconnect banner, toasts); without these globs their classes are never generated.
    "./contexts/**/*.{ts,tsx}",
    "./hooks/**/*.{ts,tsx}",
  ],
  theme: {
    container: {
      center: true,
      padding: "1.5rem",
      screens: {
        "2xl": "1400px",
      },
    },
    extend: {
      colors: {
        border: "hsl(var(--border))",
        input: "hsl(var(--input))",
        ring: "hsl(var(--ring))",
        background: "hsl(var(--background))",
        foreground: "hsl(var(--foreground))",
        primary: {
          DEFAULT: "hsl(var(--primary))",
          foreground: "hsl(var(--primary-foreground))",
          fill: "hsl(var(--primary-fill))",
          "fill-foreground": "hsl(var(--primary-fill-foreground))",
          tint: "hsl(var(--primary-tint))",
        },
        sunken: "hsl(var(--sunken))",
        ink: {
          2: "hsl(var(--muted-foreground))",
          3: "hsl(var(--ink-3))",
        },
        rule: {
          DEFAULT: "hsl(var(--border))",
          strong: "hsl(var(--rule-strong))",
        },
        late: {
          DEFAULT: "hsl(var(--late))",
          tint: "hsl(var(--late-tint))",
        },
        due: {
          DEFAULT: "hsl(var(--due))",
          tint: "hsl(var(--due-tint))",
        },
        ok: {
          DEFAULT: "hsl(var(--ok))",
          tint: "hsl(var(--ok-tint))",
        },
        secondary: {
          DEFAULT: "hsl(var(--secondary))",
          foreground: "hsl(var(--secondary-foreground))",
        },
        muted: {
          DEFAULT: "hsl(var(--muted))",
          foreground: "hsl(var(--muted-foreground))",
        },
        accent: {
          DEFAULT: "hsl(var(--accent))",
          foreground: "hsl(var(--accent-foreground))",
        },
        destructive: {
          DEFAULT: "hsl(var(--destructive))",
          foreground: "hsl(var(--destructive-foreground))",
        },
        card: {
          DEFAULT: "hsl(var(--card))",
          foreground: "hsl(var(--card-foreground))",
        },
        popover: {
          DEFAULT: "hsl(var(--popover))",
          foreground: "hsl(var(--popover-foreground))",
        },
        chart: {
          1: "hsl(var(--chart-1))",
          2: "hsl(var(--chart-2))",
          3: "hsl(var(--chart-3))",
          4: "hsl(var(--chart-4))",
          5: "hsl(var(--chart-5))",
          current: "hsl(var(--chart-current))",
          previous: "hsl(var(--chart-previous))",
          rest: "hsl(var(--chart-rest))",
          bar: "hsl(var(--chart-bar))",
          due: "hsl(var(--chart-due-fill))",
          late: "hsl(var(--chart-late-fill))",
          track: "hsl(var(--chart-track))",
        },
      },
      boxShadow: {
        float: "var(--shadow-float)",
      },
      borderRadius: {
        lg: "var(--radius)",
        md: "calc(var(--radius) - 2px)",
        sm: "calc(var(--radius) - 4px)",
      },
      fontFamily: {
        sans: ["var(--font-rubik)", ...defaultTheme.fontFamily.sans],
        mono: ["var(--font-plex-mono)", ...defaultTheme.fontFamily.mono],
      },
      keyframes: {
        "accordion-down": {
          from: { height: "0" },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: "0" },
        },
        shimmer: {
          "0%": { transform: "translateX(-100%)" },
          "100%": { transform: "translateX(100%)" },
        },
        "conveyor-flow": {
          "0%": { transform: "translateX(100%)" },
          "100%": { transform: "translateX(-100%)" },
        },
        "wip-pulse": {
          "0%, 100%": { opacity: "1", transform: "scale(1)" },
          "50%": { opacity: "0.7", transform: "scale(1.05)" },
        },
        // Dashboard chart kit: one quiet entrance per mark (used with motion-safe: only).
        "chart-draw": {
          from: { strokeDashoffset: "1" },
          to: { strokeDashoffset: "0" },
        },
        "chart-grow-x": {
          from: { transform: "scaleX(0)" },
          to: { transform: "scaleX(1)" },
        },
        "chart-grow-y": {
          from: { transform: "scaleY(0)" },
          to: { transform: "scaleY(1)" },
        },
        "chart-fade": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
        "breathe": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.65" },
        },
      },
      animation: {
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "pulse-slow": "breathe 3s ease-in-out infinite",
        shimmer: "shimmer 2s ease-in-out infinite",
        conveyor: "conveyor-flow 2s linear infinite",
        "wip-pulse": "wip-pulse 2s ease-in-out infinite",
        "chart-draw": "chart-draw 900ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "chart-grow-x": "chart-grow-x 700ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "chart-grow-y": "chart-grow-y 700ms cubic-bezier(0.22, 1, 0.36, 1) both",
        "chart-fade": "chart-fade 500ms ease-out both",
      },
    },
  },
  plugins: [
    animatePlugin,
    // Custom variant for hover-capable devices only (excludes touch)
    plugin(({ addVariant }) => {
      addVariant("can-hover", "@media (hover: hover) and (pointer: fine)");
    }),
  ],
};

export default config;

