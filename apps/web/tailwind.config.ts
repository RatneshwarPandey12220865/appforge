import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#07080c",
          900: "#0c0e14",
          850: "#11141c",
          800: "#161a24",
          700: "#222838",
          600: "#2f3649",
        },
        ember: {
          300: "#fdba74",
          400: "#fb923c",
          500: "#f97316",
          600: "#ea580c",
        },
      },
      fontFamily: {
        sans: ["var(--font-sans)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      keyframes: {
        pulseDot: { "0%,100%": { opacity: "0.3" }, "50%": { opacity: "1" } },
      },
      animation: { "pulse-dot": "pulseDot 1.2s ease-in-out infinite" },
    },
  },
  plugins: [],
};

export default config;
