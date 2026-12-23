import colors from 'tailwindcss/colors.js';

/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  future: { hoverOnlyWhenSupported: true },
  content: [
    "./index.html",
    "./App.tsx",
    "./index.tsx",
    "./components/**/*.{js,ts,jsx,tsx}",
    "./views/**/*.{js,ts,jsx,tsx}",
    "./hooks/**/*.{js,ts,jsx,tsx}",
    "./utils/**/*.{js,ts,jsx,tsx}",
    "./services/**/*.{js,ts,jsx,tsx}",
    "./types/**/*.{js,ts,jsx,tsx}"
  ],
  // The dashboard widgets build accent classes at runtime (`bg-${color}-500/10`); the removed Play CDN used to
  // generate them on the fly, so the accents it can receive are safelisted here.
  safelist: [
    { pattern: /^(bg|text|border)-(blue|amber|indigo|rose|emerald|purple|sky|cyan|violet|teal|orange)-(400|500|600)(\/(5|10|15|20|25|30))?$/, variants: ['dark', 'group-hover'] },
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['-apple-system', 'BlinkMacSystemFont', '"SF Pro Text"', '"SF Pro Display"', '"SF Pro"', 'sans-serif'],
        // New pages (UI_UX_DESIGN_REFERENCE.md §1.2)
        rp: ['"Urbanist Variable"', 'Urbanist', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
      },
      fontSize: {
        // Smallest size in the system: 11px, for pills and counters only (UI-002, decision C-2).
        // Informational text uses text-xs (12px) or larger. text-3xs was retired.
        '2xs': ['0.6875rem', { lineHeight: '1rem' }],
      },
      zIndex: {
        // Local layering inside a component (content above its own decoration).
        'raised': '10',
        'float': '20',
        'dropdown': '30',
        'sticky': '40',
        'modal-backdrop': '50',
        'modal': '60',
        'popover': '70',
        'toast': '80',
        'tooltip': '90',
      },
      colors: {
        // `gray` renders as Tailwind's neutral scale (previously remapped by the removed Play CDN config,
        // which is what users saw) — now decided in the one compiled config (UI-008, C-13).
        gray: colors.neutral,
        primary: {
          50: 'rgb(var(--primary-50) / <alpha-value>)',
          100: 'rgb(var(--primary-100) / <alpha-value>)',
          200: 'rgb(var(--primary-200) / <alpha-value>)',
          300: 'rgb(var(--primary-300) / <alpha-value>)',
          400: 'rgb(var(--primary-400) / <alpha-value>)',
          500: 'rgb(var(--primary-500) / <alpha-value>)',
          600: 'rgb(var(--primary-600) / <alpha-value>)',
          700: 'rgb(var(--primary-700) / <alpha-value>)',
          800: 'rgb(var(--primary-800) / <alpha-value>)',
          900: 'rgb(var(--primary-900) / <alpha-value>)',
        },
        // Departure Board (flag UI_DEPARTURE_BOARD): fixed palette, same in light and dark
        board: {
          bg: '#14161A',
          ink: '#14161A',
          paper: '#F4F1EA',
          amber: '#F5C518',
          muted: '#8B8F98',
          line: '#2A2D34',
          ok: '#4ADE80',
        },
        // New pages (UI_UX_DESIGN_REFERENCE.md §1.4): variables defined in components/new/new.css, scoped to .rp-root
        rp: {
          canvas: 'rgb(var(--rp-canvas) / <alpha-value>)',
          glow: 'rgb(var(--rp-glow) / <alpha-value>)',
          surface: 'rgb(var(--rp-surface) / <alpha-value>)',
          inset: 'rgb(var(--rp-inset) / <alpha-value>)',
          line: 'rgb(var(--rp-line) / <alpha-value>)',
          ink: 'rgb(var(--rp-ink) / <alpha-value>)',
          'on-ink': 'rgb(var(--rp-on-ink) / <alpha-value>)',
          paper: 'rgb(var(--rp-paper) / <alpha-value>)',
          muted: 'rgb(var(--rp-muted) / <alpha-value>)',
          green: 'rgb(var(--rp-green) / <alpha-value>)',
          rust: 'rgb(var(--rp-rust) / <alpha-value>)',
          mustard: 'rgb(var(--rp-mustard) / <alpha-value>)',
          'on-mustard': 'rgb(var(--rp-on-mustard) / <alpha-value>)',
          ochre: 'rgb(var(--rp-ochre) / <alpha-value>)',
          sea: 'rgb(var(--rp-sea) / <alpha-value>)',
          navy: 'rgb(var(--rp-navy) / <alpha-value>)',
          plum: 'rgb(var(--rp-plum) / <alpha-value>)',
        },
        at: {
          forest: 'rgb(var(--at-forest) / <alpha-value>)',
          emerald: 'rgb(var(--at-emerald) / <alpha-value>)',
          gold: 'rgb(var(--at-gold) / <alpha-value>)',
          'gold-soft': 'rgb(var(--at-gold-soft) / <alpha-value>)',
          'passport-bg': 'rgb(var(--at-passport-bg) / <alpha-value>)',
          'passport-ink': 'rgb(var(--at-passport-ink) / <alpha-value>)',
          upcoming: 'rgb(var(--at-upcoming) / <alpha-value>)',
          transit: 'rgb(var(--at-transit) / <alpha-value>)',
        },
        // Flights 2.1 semantic aviation palette (components/new/new.css, scoped to .rp-root)
        av: {
          passport: 'rgb(var(--av-passport) / <alpha-value>)',
          'passport-mid': 'rgb(var(--av-passport-mid) / <alpha-value>)',
          'passport-accent': 'rgb(var(--av-passport-accent) / <alpha-value>)',
          'passport-gold': 'rgb(var(--av-passport-gold) / <alpha-value>)',
          delay: 'rgb(var(--av-delay) / <alpha-value>)',
          'delay-deep': 'rgb(var(--av-delay-deep) / <alpha-value>)',
          'delay-amber': 'rgb(var(--av-delay-amber) / <alpha-value>)',
          'delay-bar': 'rgb(var(--av-delay-bar) / <alpha-value>)',
          'aircraft-sky': 'rgb(var(--av-aircraft-sky) / <alpha-value>)',
          'aircraft-blueprint': 'rgb(var(--av-aircraft-blueprint) / <alpha-value>)',
          'aircraft-bar': 'rgb(var(--av-aircraft-bar) / <alpha-value>)',
          signage: 'rgb(var(--av-signage) / <alpha-value>)',
          'signage-ink': 'rgb(var(--av-signage-ink) / <alpha-value>)',
          early: 'rgb(var(--av-early) / <alpha-value>)',
          late: 'rgb(var(--av-late) / <alpha-value>)',
        },
        // Blue shades are variable-driven (--blue-* in styles.css)
        blue: {
          50: 'rgb(var(--blue-50) / <alpha-value>)',
          100: 'rgb(var(--blue-100) / <alpha-value>)',
          400: 'rgb(var(--blue-400) / <alpha-value>)',
          500: 'rgb(var(--blue-500) / <alpha-value>)',
          600: 'rgb(var(--blue-600) / <alpha-value>)',
          700: 'rgb(var(--blue-700) / <alpha-value>)',
          950: 'rgb(var(--blue-950) / <alpha-value>)',
        },
        'light-bg': 'rgb(var(--light-bg) / <alpha-value>)',
        'light-card': 'rgba(255, 255, 255, 0.75)',
        'light-text': '#0F172A',
        'light-text-secondary': '#334155',
        'light-separator': 'rgba(0, 0, 0, 0.08)',
        'light-fill': '#F8FAFC',

        'dark-bg': 'rgb(var(--dark-bg) / <alpha-value>)',
        'dark-card': 'rgba(23, 23, 23, 0.75)',
        'dark-text': '#FFFFFF',
        'dark-text-secondary': '#E2E8F0',
        'dark-separator': 'rgba(255, 255, 255, 0.1)',
        'dark-fill': 'rgba(30, 34, 48, 0.5)',

        semantic: {
          red: '#FF3B30',
          green: '#34C759',
          yellow: '#FFCC00',
          blue: '#007AFF',
        },
        'semantic-red': '#FF3B30',
        'semantic-green': '#34C759',
        'semantic-yellow': '#FFCC00',
        'semantic-blue': '#007AFF',
      },
      boxShadow: {
        'card': '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -2px rgba(0, 0, 0, 0.05)',
        'modal': '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
        'glass-card': '0 8px 30px -4px rgba(0, 0, 0, 0.3), inset 0 1px 0 0 rgba(255, 255, 255, 0.1)',
        'glass-modal': '0 20px 50px -10px rgba(0, 0, 0, 0.5), inset 0 1px 0 0 rgba(255, 255, 255, 0.15)',
        'glass-light-card': '0 8px 24px -4px rgba(0, 0, 0, 0.06), inset 0 1px 0 0 rgba(255, 255, 255, 0.8)',
        'neu-raised-light': '2px 2px 4px rgba(0,0,0,0.1), -2px -2px 4px rgba(255,255,255,0.8)',
        'neu-inset-light': 'inset 2px 2px 4px rgba(0,0,0,0.05), inset -2px -2px 4px rgba(255,255,255,0.5)',
        'neu-raised-dark': '2px 2px 4px rgba(0,0,0,0.5), -2px -2px 4px rgba(255,255,255,0.05)',
        'neu-inset-dark': 'inset 2px 2px 4px rgba(0,0,0,0.5), inset -2px -2px 4px rgba(255,255,255,0.05)',
      },
      borderRadius: {
        // New pages: page cards, deal/trip cards and modals, inset panels
        'rp-sheet': '28px',
        'rp-card': '28px',
        'rp-tile': '22px',
        'rp-inset': '16px',
        'xl': '12px',
        '2xl': '16px',
        '3xl': '24px',
      },
      backgroundSize: {
        '200%': '200% 100%',
      },
      transitionTimingFunction: {
        'glass': 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
      transitionDuration: {
        '180': '180ms',
      },
      spacing: {
        '4.5': '1.125rem',
      },
      animation: {
        celebrate: 'celebrate 1s ease-in-out',
        'fade-in-up': 'fadeInUp 0.2s ease-out',
        'bg-pan': 'bg-pan 3s linear infinite',
        shimmer: 'shimmer 1.6s ease-in-out infinite',
      },
      keyframes: {
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
        celebrate: {
          '0%, 100%': { transform: 'scale(1)' },
          '25%': {
            transform: 'scale(1.03)',
            backgroundColor: 'rgba(52, 199, 89, 0.2)'
          },
        },
        fadeInUp: {
          'from': { opacity: 0, transform: 'translateY(10px)' },
          'to': { opacity: 1, transform: 'translateY(0)' },
        },
        'bg-pan': {
          '0%': { backgroundPosition: '200% center' },
          '100%': { backgroundPosition: '0% center' },
        }
      }
    }
  },
  plugins: [],
}
