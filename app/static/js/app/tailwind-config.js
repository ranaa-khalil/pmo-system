
// Tailwind design tokens (brand colors, shadows, radii, easing). The CDN
// is gone since ADR-07 — guard the global so a missing `tailwind` object
// never throws an uncaught ReferenceError on every boot (QA F6).
if (typeof tailwind !== 'undefined') {
        tailwind.config = {
            theme: {
                extend: {
                    fontFamily: { sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'] },
                    colors: {
                        brand: {
                            /* Fallback chain: tenant branding → violet. Without the
                               fallback, an unbranded tenant renders bg-brand-600 as
                               transparent and white labels become invisible. */
                            50: 'color-mix(in srgb, var(--brand-color, var(--accent)) 5%, var(--bg))',
                            100: 'color-mix(in srgb, var(--brand-color, var(--accent)) 10%, var(--bg))',
                            200: 'color-mix(in srgb, var(--brand-color, var(--accent)) 20%, var(--bg))',
                            300: 'color-mix(in srgb, var(--brand-color, var(--accent)) 35%, var(--bg))',
                            400: 'color-mix(in srgb, var(--brand-color, var(--accent)) 55%, var(--bg))',
                            500: 'color-mix(in srgb, var(--brand-color, var(--accent)) 70%, var(--bg))',
                            600: 'var(--brand-color, var(--accent))',
                            700: 'color-mix(in srgb, var(--brand-color, var(--accent)) 85%, var(--text))',
                            800: 'color-mix(in srgb, var(--brand-color, var(--accent)) 65%, var(--text))',
                            900: 'color-mix(in srgb, var(--brand-color, var(--accent)) 45%, var(--text))',
                            950: 'color-mix(in srgb, var(--brand-color, var(--accent)) 25%, var(--text))',
                        },
                        ink: {
                            50: '#fbfbfd', 100: '#f5f5f7', 200: '#e8e8ed',
                            300: '#d2d2d7', 400: '#aeaeb2', 500: '#86868b',
                            600: '#6e6e73', 700: '#3a3a3c', 800: '#1d1d1f',
                            900: '#1d1d1f', 950: '#0d0d0f',
                        }
                    },
                    boxShadow: {
                        'xs': '0 1px 2px 0 rgba(0,0,0,0.04)',
                        'soft': '0 1px 3px 0 rgba(0,0,0,0.04), 0 1px 2px -1px rgba(0,0,0,0.02)',
                        'card': '0 1px 3px 0 rgba(0,0,0,0.05), 0 0 0 1px rgba(0,0,0,0.03)',
                        'card-hover': '0 8px 30px -6px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)',
                        'lift': '0 20px 60px -12px rgba(0,0,0,0.10), 0 2px 8px -2px rgba(0,0,0,0.04)',
                        'modal': '0 24px 80px -8px rgba(0,0,0,0.12), 0 2px 8px -2px rgba(0,0,0,0.06), 0 0 0 1px rgba(0,0,0,0.04)',
                        'glow': '0 4px 20px -4px rgba(35,131,226,0.15)',
                    },
                    borderRadius: {
                        '2xl': '1rem', '3xl': '1.25rem', '4xl': '1.75rem',
                    },
                    transitionTimingFunction: {
                        'spring': 'cubic-bezier(0.25, 0.46, 0.45, 0.94)',
                        'out-expo': 'cubic-bezier(0.16, 1, 0.3, 1)',
                    }
                }
            }
        }
}
