# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v57.0.0/
before writing any code.

---

# This app, specifically

The React Native/Expo app, built to the approved "Field Console" design
(`docs/adr/0005-field-console-ui.md`, including its native addendum).
`apps/web-app/src/dashboards/*.jsx` remains a reference for API call
sequences, but **web-app has not been restyled in this repo** - ADR-0005's
web-app sections describe work that lives in the separate web repo. Until
that lands here, this app is the only place the design tokens exist.

**Read the root `AGENTS.md` and `STRUCTURE.md` first** - this app follows
the same contract-first discipline as the rest of the repo.
`packages/contracts/openapi/*.yaml` is the source of truth for every
request/response shape any screen here uses.

## Layout

```
theme.js                 design tokens (apps/shared-ui/src/tokens.js does not exist in this repo yet)
services/platform.js     API client   ) hand-copied from shared-ui, see
services/auth.js         login/JWT    ) each file's header
services/demo.js         in-memory backend (originally ported from web-app's mockApi.js, which is not in this repo)
lib/session.js           session + expo-secure-store persistence
lib/hooks.js             useLoad / useAction / useToast / useAreaName
lib/nav.js               the stack navigator (90 lines, no dependency)
lib/razorpay.js          legacy Razorpay Checkout helper (unused; do not wire into this app)
lib/google.js            Google sign-in (native module; lib/google.web.js is a no-op)
components/ui.js         buttons, cards, badges, pills, icons, sheets
components/SiteMap.js    OSM tile map (sends the User-Agent/Referer OSM requires; falls back to CARTO), no native module
components/RazorpaySheet.js  legacy Razorpay WebView sheet (unused; do not mount in this app)
components/DepthGauge.js the depth ruler, in Views rather than SVG
components/StageViews.js the 13-stage rail and the 5 customer steps
components/AppShell.js   top bar, page header, tab bar
screens/contractor/WalkIn.js  "New walk-in job" for a customer with no account (see docs/BACKEND_INTEGRATION.md)
screens/index.js         route table + the tabs each role gets
screens/**               one file per screen, grouped by role
```

## Rules specific to this app

- **Do not add a dependency without a reason in the PR description**, and
  prefer none: every UI primitive here is core React Native on purpose (the
  table in ADR-0005's addendum says what was skipped and why). Adding
  `react-navigation`, `react-native-svg`, `react-native-maps` or
  `react-native-webview` is a legitimate future change - but it is a native
  module, so `npx expo install <pkg>` (not `npm install`), and it takes
  the app out of Expo Go.
- **Colours, type, stage labels and INR formatting come from `theme.js`.**
  Don't hand-write a hex value or re-label a job stage in a screen. If
  a shared `tokens.js` is ever added to `apps/shared-ui`, keep the two in sync by hand -
  there is no build tooling sharing code between the Vite workspace and
  this app, which is also why this app is **deliberately excluded from the
  root npm workspace** (Metro has known issues resolving hoisted
  `node_modules`).
- **Client-side role routing is presentation only** (ADR-0002). The
  boundary is every service's `require_role()`. Role is chosen once, at
  registration; the sign-in screen must never ask for it again.
- **Screens take `params` as a prop** (`screens/index.js` maps route names
  to components) and navigate with `useNav()`'s
  `navigate` / `replace` / `reset` / `goBack`.
- **404 is a normal answer** from `GET /v1/quotations/job/{id}/latest`,
  `.../completion/result` and `/v1/service-areas/lookup`. Catch it and show
  the empty state; don't surface it as an error.
- **Money is a decimal string.** For supported non-payment API operations,
  pass monetary values such as `total_estimate` back exactly as received;
  `formatInr()` is for display only.
- **Payments are intentionally outside this app's product scope.** Customers
  and contractors settle both cash and online payments externally, outside
  the app. Do not add payment UI, checkout actions, cash-received controls,
  payment records, payment-status management, or payment-related test steps.
  Do not invoke payment endpoints from native screens or describe payments
  as an unfinished app feature that should be wired later.
- Backend payment endpoints or logic may remain for compatibility with other
  services. Their presence does not make payment a native-app capability.
  The demo backend's payment simulation routes are legacy/unwired from the
  native app and must remain unused by its screens.
- `lib/razorpay.js` and `components/RazorpaySheet.js` are dormant legacy
  scaffolding. Do not import, mount, activate, or extend them as part of
  native-app work. Their existence is not a roadmap commitment.

## What has actually been run

Report honestly, per the root AGENTS.md:

- `npm run lint` - clean.
- `npm run bundle-check` - successful iOS Metro bundle. The app-local
  `package.json` script explicitly passes `--platform ios`; the
  `ci-borewell-native.yml` workflow does not bundle Android.
- `npm run web` + a headless browser at 390x844: signed in as the seeded
  demo accounts and walked the current screens. The customer quote flow
  tested here is quotation review/approval, not payment. A rig owner
  accepts a booking request (the listing flips to Reserved and drops out
  of the searchable count). No console or page errors were reported.
- Payment functionality is intentionally not part of the native app and
  is not a supported user flow. The in-memory `services/demo.js` retains
  legacy payment simulation routes, but native screens must not call them.
  `CustomerJob.js` presents quotation approval, job progress and completion
  details; it must not present a payment action. Razorpay helpers remain
  unused legacy scaffolding and have not been exercised with real
  credentials or on a device. Do not report native online checkout,
  customer cash payment, or in-app payment tracking as supported.
- Walk-in customers, headless against `services/demo.js`: the contractor
  creates a walk-in job, prepares the quotation and records the customer's
  agreement. This flow ends without recording or tracking payment; cash
  and online settlement happen externally. Payment simulation routes are
  not part of the walk-in flow. Not run against the real services from the app.
- UI/UX pass (shared states in `components/ui.js`: pressed/hover/keyboard
  focus, accessibility roles and labels, skeletons, `LoadError` with retry,
  per-field validation, confirmations before decline/reject/release/sign-out,
  pull-to-refresh, content capped at `layout.content` on wide screens):
  the reported headless run walked every tab of all four roles at 390, 820
  and 1366 px wide, with scripted checks of confirmations, form errors and
  keyboard-only focus. Pull-to-refresh and native focus styling were not
  exercised; they need a device.
- The CI workflow for this app runs lint and an iOS Metro bundle check; it
  does **not** run on a physical device or simulator, and does not validate
  Android layout, `expo-secure-store`, or the Android back button. The
  headless web preview exercises the shared JavaScript but is not a
  substitute for a native-device test.

## Native modules

`react-native-webview` is retained for the dormant legacy Razorpay sheet;
it is not an active app capability and must not be wired into payment UI.
`@react-native-google-signin/google-signin` supports Google sign-in (the
library Expo's Google-authentication guide recommends; a browser-redirect
flow has Android custom-scheme pitfalls). Both are native, so **the app no
longer runs in Expo Go** - use a development build or the APK.
`npx expo install` could not reach Expo's API when they were added, so
`react-native-webview` was installed with `npm install` at the version in
`expo/bundledNativeModules.json`, and google-signin at 17.0.0 from npm.
Run `npx expo install --check` when you can.

## Local development

Copy `.env.example` to `.env` and use your machine's real LAN IP, not
`localhost` - see `services/platform.js`'s comment for why. With no `.env`
at all the app starts in demo mode against `services/demo.js`, which is
intentional (ADR-0005 addendum, point 3).
