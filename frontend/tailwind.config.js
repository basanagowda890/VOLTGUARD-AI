/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        vg: {
          bg: '#080D18',
          sidebar: '#0C1423',
          card: '#111D30',
          'card-hover': '#16243B',
          elevated: '#182842',
          border: 'rgba(148, 163, 184, 0.14)',
          'border-strong': 'rgba(148, 163, 184, 0.24)',
          primary: '#3B82F6',
          secondary: '#06B6D4',
          accent: '#8B5CF6',
          text: '#F8FAFC',
          muted: '#94A3B8',
          success: '#22C55E',
          warning: '#F59E0B',
          danger: '#EF4444',
        },
      },
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(2, 6, 23, 0.45), 0 8px 24px -12px rgba(2, 6, 23, 0.65)',
        'card-hover': '0 4px 16px -4px rgba(59, 130, 246, 0.15), 0 12px 28px -12px rgba(2, 6, 23, 0.75)',
        glow: '0 0 0 1px rgba(59, 130, 246, 0.35), 0 8px 24px -8px rgba(59, 130, 246, 0.25)',
      },
      backgroundImage: {
        'grid-subtle':
          'linear-gradient(to right, rgba(148, 163, 184, 0.04) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.04) 1px, transparent 1px)',
      },
      backgroundSize: {
        'grid-24': '24px 24px',
      },
    },
  },
  plugins: [],
};
