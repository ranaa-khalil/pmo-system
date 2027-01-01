# Obelion PMO — prototype

A clickable, working prototype of the Obelion PMO revamp: Notion-style design, light and dark themes, and the PMO chain from vision to signed-off release.

Sign in with any demo account (password `demo1234`). Everything works in the browser — gates with evidence, scope snapshots, decisions, backlog and boards, Copilot proposals, reports, team workload, GitHub configuration — and is saved in that browser (`localStorage`). **Settings → Workspace → Reset demo data** restores the sample data. GitHub sync, AI and email are simulated.

See [docs/REVAMP-NOTES.md](docs/REVAMP-NOTES.md) for the site map and how every flow changed from the live product.

## Run it locally

```bash
npm install
npm run dev
# open http://localhost:3000
```

Requires Node 20 or newer.

## Put it on GitHub and Vercel

1. Create an empty repository on GitHub (no README), then from this folder:
   ```bash
   git init
   git add .
   git commit -m "Obelion PMO prototype"
   git branch -M main
   git remote add origin https://github.com/<you>/<repo>.git
   git push -u origin main
   ```
2. In Vercel: **Add New → Project → Import** the repository. Vercel detects Next.js; keep the defaults and press **Deploy**. No environment variables are needed.
3. Every push to `main` redeploys; every pull request gets its own preview link.

## What's where

```
src/
  app/
    globals.css          Design tokens (light + dark) and Tailwind theme mapping
    layout.tsx           Root layout, no-flash theme script
    login/               Sign in, forgot password, demo accounts
    page.tsx             Home — capture, briefing, Needs you, drift radar
    tasks/ work/         Tasks (mine/team) and the cross-project Work board
    projects/            All projects + project page (grouped tabs)
    roadmap/ decisions/ reports/ clients/ team/ settings/ profile/
  components/
    ui.tsx               Design-system components (Button, Tag, Tabs, Drawer, Menu, Skeleton…)
    shell.tsx            Collapsible sidebar, header, ⌘K, notifications, toasts
    item-drawer.tsx      Backlog item details, opened via ?item=
    kanban.tsx           Drag-and-drop board
    decision-log.tsx     Decisions with supersede
    copilot-panel.tsx    Copilot (answers with sources; changes need confirmation)
    project-wizard.tsx   New project in 4 steps
    project/             Project tab components
  lib/
    types.ts             Data model and the single lifecycle (PHASES)
    seed.ts              Demo data — edit freely, bump SEED_VERSION to refresh browsers
    selectors.ts         Every count, status and gate check is computed here
    copilot.ts           Copilot rules (prototype)
    store.tsx            App state, actions and browser persistence
    theme.tsx            Theme preference
    dates.ts             One date format everywhere ("30 Sep 2026")
```

## Design system

- **Tokens** are CSS variables in `src/app/globals.css`. `:root` holds light values and `.dark` overrides them. Tailwind classes such as `bg-bg`, `text-muted`, `border-line`, `bg-tone-red-bg text-tone-red` map to them, so every component switches theme automatically.
- **Type:** Inter (self-hosted via `@fontsource-variable/inter`). Title 36/700, heading 20/600, body 14, caption 12.
- **Colour:** warm greys, one blue accent. Status colours always come with a word (a tag says "Overdue", it's never just orange).
- **Brand:** `public/brand/` holds the Obelion PMO logo for light and dark backgrounds and the app icon. `src/app/icon.svg` is the favicon (it follows the browser's light/dark setting) and `src/app/apple-icon.png` is the home-screen icon.
- **Components** live in `src/components/ui.tsx`.
- **Motion:** quick (120–220 ms) for interaction, slow shimmer (1.6 s) for loading skeletons, all disabled under reduce-motion. Scrollbars appear only while scrolling.

## Product rules the prototype enforces

1. **One number, one definition.** Screens never count things themselves; they call `lib/selectors.ts`, so "3 of 24 done" is the same on every page.
2. **KPIs have a direction.** "Lower is better" metrics (e.g. incident response time) show real progress instead of 100%.
3. **One lifecycle** for items, releases and gates: Requirements → Design → Development → Testing → UAT → Pre-release → Released. Each step is approved by one role (`GATE_APPROVER` in `lib/types.ts`).
4. **Separation of duties.** If the Tech Lead also holds QA, DevOps or Business Lead, those roles are flagged as self-approval and the lead is warned on Home.
5. **Past milestones show as Missed**, never under "Upcoming".
6. **Empty states explain and offer the next action.**
7. **No developer or internal text** in the product UI.

## Moving from prototype to product

The UI reads and writes only through `useStore()` in `lib/store.tsx`. To connect a real backend, replace the bodies of the actions there with API calls (or server actions) and load the initial state from the server instead of `createSeed()`. The screens don't need to change.
