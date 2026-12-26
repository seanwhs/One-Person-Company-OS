import animate from 'tailwindcss-animate';

/** Shophouse palette — cream paper, terracotta roof, jade gate, ochre light. */
const cssVar = (name) => `hsl(var(--${name}))`;

export default {
  darkMode: ['class', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    container: { center: true, padding: '1.5rem', screens: { '2xl': '1400px' } },
    extend: {
      colors: {
        border: cssVar('border'),
        input: cssVar('input'),
        ring: cssVar('ring'),
        background: cssVar('background'),
        foreground: cssVar('foreground'),
        primary: { DEFAULT: cssVar('primary'), foreground: cssVar('primary-foreground') },
        secondary: { DEFAULT: cssVar('secondary'), foreground: cssVar('secondary-foreground') },
        destructive: { DEFAULT: cssVar('destructive'), foreground: cssVar('destructive-foreground') },
        success: { DEFAULT: cssVar('success'), foreground: cssVar('success-foreground') },
        warn: { DEFAULT: cssVar('warn'), foreground: cssVar('warn-foreground') },
        muted: { DEFAULT: cssVar('muted'), foreground: cssVar('muted-foreground') },
        accent: { DEFAULT: cssVar('accent'), foreground: cssVar('accent-foreground') },
        card: { DEFAULT: cssVar('card'), foreground: cssVar('card-foreground') },
        popover: { DEFAULT: cssVar('popover'), foreground: cssVar('popover-foreground') },
        shophouse: {
          cream: '#FBF6EE',
          paper: '#F4EADB',
          ink: '#1F2937',
          terracotta: '#C4552B',
          jade: '#186A5E',
          ochre: '#C8912A',
          midnight: '#16212E',
          plum: '#5B3A6B',
        },
      },
      fontFamily: {
        display: ['Fraunces', 'Iowan Old Style', 'Georgia', 'serif'],
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      borderRadius: { lg: 'var(--radius)', md: 'calc(var(--radius) - 2px)', sm: 'calc(var(--radius) - 4px)' },
      boxShadow: {
        paper: '0 1px 2px rgba(31,41,55,.06), 0 12px 30px -18px rgba(31,41,55,.35)',
        lift: '0 2px 4px rgba(31,41,55,.08), 0 24px 48px -24px rgba(31,41,55,.45)',
        inset: 'inset 0 1px 0 rgba(255,255,255,.6)',
      },
      keyframes: {
        'accordion-down': { from: { height: '0' }, to: { height: 'var(--radix-accordion-content-height)' } },
        'accordion-up': { from: { height: 'var(--radix-accordion-content-height)' }, to: { height: '0' } },
        'fade-up': { from: { opacity: '0', transform: 'translateY(12px)' }, to: { opacity: '1', transform: 'none' } },
        'pulse-ring': { '0%,100%': { opacity: '.35', transform: 'scale(1)' }, '50%': { opacity: '.9', transform: 'scale(1.06)' } },
        drift: { from: { backgroundPosition: '0% 50%' }, to: { backgroundPosition: '100% 50%' } },
      },
      animation: {
        'accordion-down': 'accordion-down .2s ease-out',
        'accordion-up': 'accordion-up .2s ease-out',
        'fade-up': 'fade-up .45s cubic-bezier(.22,1,.36,1) both',
        'pulse-ring': 'pulse-ring 2.2s ease-in-out infinite',
        drift: 'drift 26s linear infinite alternate',
      },
      backgroundImage: {
        grain: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='3'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)' opacity='.045'/%3E%3C/svg%3E\")",
      },
    },
  },
  plugins: [animate],
};
