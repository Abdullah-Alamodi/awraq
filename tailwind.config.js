/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Inter"', '"IBM Plex Sans"', "system-ui", "sans-serif"],
        arabic: ['"IBM Plex Sans Arabic"', '"Cairo"', "system-ui", "sans-serif"],
        mono: ['"JetBrains Mono"', "monospace"],
      },
      colors: {
        hl: {
          yellow: "#EFE3A6",
          green: "#CDE0CA",
          blue: "#C6DAE6",
          pink: "#E9CCD2",
          lavender: "#DAD0E8",
          apricot: "#F2D4B7",
        },
      },
    },
  },
  plugins: [],
};
