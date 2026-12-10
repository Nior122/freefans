/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './index.tsx',
    './components/**/*.{ts,tsx}',
    './services/**/*.{ts,tsx}',
    './src/**/*.{ts,tsx}',
  ],
  /**
   * Class-based dark mode, not `media`.
   *
   * The app was written dark-first: `bg-black`, `text-white` and grey text are
   * everywhere, and light mode is the new direction. If the OS preference drove
   * this, a visitor whose phone is in light mode would get a half-converted UI
   * with no way out. `class` puts the switch in the page (and in localStorage)
   * so the toggle actually controls it, and so the first paint can be decided by
   * an inline script before anything renders.
   */
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
