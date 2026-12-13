/** Tailwind build config — ADR-07: compiled Tailwind replaces the Play CDN.
 *
 *  theme.extend is copied VERBATIM from app/static/js/app/tailwind-config.js
 *  (the Play CDN's runtime config). The CDN was Tailwind v3.4.17; the build
 *  pins the same version, so the compiled artifact generates the exact same
 *  utilities the JIT did — zero visual change is the acceptance gate
 *  (tests/test_css_coverage.py).
 *
 *  The token keys below consume app/static/css/tokens.css (§6) via var()
 *  where Tailwind supports it. Every addition is a NEW name — nothing the
 *  CDN generated today is renamed, overridden or removed.
 *
 *  NOTE on `colors.brand`: it stays the TENANT-DYNAMIC palette
 *  (color-mix over --brand-color, violet default) — that is what
 *  text-brand-600 etc. rendered under the CDN. The §6 static indigo scale
 *  lives in tokens.css as --brand-50…700 and is a separate system.
 */
module.exports = {
    /* Redesign themes: the .dark class on <html> owns dark mode (tokens.css).
       "Match system" toggles the class from prefers-color-scheme in JS. */
    darkMode: 'class',
    content: [
        './app/templates/**/*.html',
        './app/static/js/**/*.js',
    ],
    theme: {
        extend: {
            /* verbatim from tailwind-config.js */
            fontFamily: { sans: ['Inter Variable', 'Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'] },
            colors: {
                brand: {
                    /* Fallback chain: tenant branding → violet. Without the
                       fallback, an unbranded tenant renders bg-brand-600 as
                       transparent and white labels become invisible. */
                    50: 'color-mix(in srgb, var(--brand-color, #7c3aed) 5%, white)',
                    100: 'color-mix(in srgb, var(--brand-color, #7c3aed) 10%, white)',
                    200: 'color-mix(in srgb, var(--brand-color, #7c3aed) 20%, white)',
                    300: 'color-mix(in srgb, var(--brand-color, #7c3aed) 35%, white)',
                    400: 'color-mix(in srgb, var(--brand-color, #7c3aed) 55%, white)',
                    500: 'color-mix(in srgb, var(--brand-color, #7c3aed) 70%, white)',
                    600: 'var(--brand-color, #7c3aed)',
                    700: 'color-mix(in srgb, var(--brand-color, #7c3aed) 85%, black)',
                    800: 'color-mix(in srgb, var(--brand-color, #7c3aed) 65%, black)',
                    900: 'color-mix(in srgb, var(--brand-color, #7c3aed) 45%, black)',
                    950: 'color-mix(in srgb, var(--brand-color, #7c3aed) 25%, black)',
                },
                ink: {
                    50: '#fbfbfd', 100: '#f5f5f7', 200: '#e8e8ed',
                    300: '#d2d2d7', 400: '#aeaeb2', 500: '#86868b',
                    600: '#6e6e73', 700: '#3a3a3c', 800: '#1d1d1f',
                    900: '#1d1d1f', 950: '#0d0d0f',
                },
                /* tokens.css §6 — state colors (additive, new names) */
                state: {
                    success: 'var(--state-success, #10b981)',
                    warning: 'var(--state-warning, #f59e0b)',
                    danger: 'var(--state-danger, #ef4444)',
                    neutral: 'var(--state-neutral, #64748b)',
                },
                /* tokens.css §6 — accent (additive, new name) */
                accent: {
                    600: 'var(--accent-600, #7c3aed)',
                    /* redesign tokens — primary action colour (tokens.css) */
                    DEFAULT: 'var(--accent, #2383e2)',
                    hover: 'var(--accent-hover, #1b74cf)',
                    on: 'var(--on-accent, #ffffff)',
                },
                /* flat alias: the prototype vocabulary is text-on-accent /
                   bg-on-accent (accent.on would flatten to accent-on) */
                'on-accent': 'var(--on-accent, #ffffff)',
                /* redesign tokens — neutral surfaces (additive, new names) */
                bg: 'var(--bg, #ffffff)',
                side: 'var(--side, #f7f7f5)',
                hover: 'var(--hover, rgba(55, 53, 47, 0.06))',
                active: 'var(--active, rgba(55, 53, 47, 0.09))',
                text: 'var(--text, #37352f)',
                muted: 'var(--muted, #5f5e5a)',
                faint: 'var(--faint, #767570)',
                line: 'var(--line, #e9e9e7)',
                link: 'var(--link, #1f6fc5)',
                overlay: 'var(--overlay, rgba(15, 15, 15, 0.4))',
                callout: 'var(--callout, #f7f6f3)',
                /* redesign tokens — tone pairs: --{tone}-bg (tag background)
                   + --{tone} (tag text). Nested under `tone`/`fill` so the
                   default Tailwind gray/red/green/blue scales are untouched. */
                tone: {
                    gray:   { DEFAULT: 'var(--gray, #504f4c)',   bg: 'var(--gray-bg, #ebeae7)' },
                    red:    { DEFAULT: 'var(--red, #a0281e)',    bg: 'var(--red-bg, #ffe2dd)' },
                    orange: { DEFAULT: 'var(--orange, #8c4a10)', bg: 'var(--orange-bg, #fadec9)' },
                    yellow: { DEFAULT: 'var(--yellow, #7a5a00)', bg: 'var(--yellow-bg, #fdecc8)' },
                    green:  { DEFAULT: 'var(--green, #1f6b3a)',  bg: 'var(--green-bg, #dbeddb)' },
                    blue:   { DEFAULT: 'var(--blue, #1b5e8c)',   bg: 'var(--blue-bg, #d3e5ef)' },
                    purple: { DEFAULT: 'var(--purple, #6b3fa0)', bg: 'var(--purple-bg, #e8deee)' },
                    pink:   { DEFAULT: 'var(--pink, #8f2f5c)',   bg: 'var(--pink-bg, #f5e0e9)' },
                },
                /* solid fills: progress bars, chart lines, dots */
                fill: {
                    red: 'var(--fill-red, #e16259)',
                    orange: 'var(--fill-orange, #d9730d)',
                    yellow: 'var(--fill-yellow, #dfab01)',
                    green: 'var(--fill-green, #4dab9a)',
                    blue: 'var(--fill-blue, #2e8bd8)',
                    purple: 'var(--fill-purple, #9a6dd7)',
                    pink: 'var(--fill-pink, #d15796)',
                },
            },
            /* verbatim from tailwind-config.js */
            boxShadow: {
                'xs': '0 1px 2px 0 rgba(0,0,0,0.04)',
                'soft': '0 1px 3px 0 rgba(0,0,0,0.04), 0 1px 2px -1px rgba(0,0,0,0.02)',
                'card': '0 1px 3px 0 rgba(0,0,0,0.05), 0 0 0 1px rgba(0,0,0,0.03)',
                'card-hover': '0 8px 30px -6px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)',
                'lift': '0 20px 60px -12px rgba(0,0,0,0.10), 0 2px 8px -2px rgba(0,0,0,0.04)',
                'modal': '0 24px 80px -8px rgba(0,0,0,0.12), 0 2px 8px -2px rgba(0,0,0,0.06), 0 0 0 1px rgba(0,0,0,0.04)',
                'glow': '0 4px 20px -4px rgba(139,92,246,0.15)',
                /* tokens.css §6 — elevation ladder (additive, new names).
                   e0 is "border only": a zero shadow, never `none` (the ring
                   var chain would emit invalid CSS). */
                'e0': '0 0 #0000',
                'e1': 'var(--elevation-1, 0 1px 2px 0 rgb(0 0 0 / 0.05))',
                'e2': 'var(--elevation-2, 0 4px 12px -2px rgb(0 0 0 / 0.10))',
                'e3': 'var(--elevation-3, 0 24px 60px -12px rgb(0 0 0 / 0.18))',
                /* redesign tokens — elevation (additive, new names) */
                'token': 'var(--shadow, 0 1px 2px rgba(15, 15, 15, 0.06), 0 4px 12px rgba(15, 15, 15, 0.06))',
                'token-lg': 'var(--shadow-lg, 0 0 0 1px rgba(15, 15, 15, 0.05), 0 8px 24px rgba(15, 15, 15, 0.16))',
                'pop': 'var(--shadow-lg, 0 0 0 1px rgba(15, 15, 15, 0.05), 0 8px 24px rgba(15, 15, 15, 0.16))',
            },
            /* verbatim from tailwind-config.js */
            borderRadius: {
                '2xl': '1rem', '3xl': '1.25rem', '4xl': '1.75rem',
                /* tokens.css §6 — radii 6/8/10/999 only (additive, new names) */
                'token-sm': 'var(--radius-sm, 6px)',
                'token-md': 'var(--radius-md, 8px)',
                'token-lg': 'var(--radius-lg, 10px)',
                'token-pill': 'var(--radius-pill, 999px)',
                /* redesign tokens — 12px modals / portal cards */
                'token-xl': 'var(--radius-xl, 12px)',
            },
            /* verbatim from tailwind-config.js */
            transitionTimingFunction: {
                'spring': 'cubic-bezier(0.25, 0.46, 0.45, 0.94)',
                'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
            },
            /* tokens.css §6 — motion 150–200ms (additive, new names) */
            transitionDuration: {
                'fast': 'var(--motion-fast, 150ms)',
                'base': 'var(--motion-base, 200ms)',
            },
        },
    },
    plugins: [],
};
