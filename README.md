# Midnight

Local-first dating and random chat by DOGS.

Built by DOGS with Vite, Svelte 5, Tailwind CSS v4, plain JavaScript, and Cloudflare Workers, D1, R2, and Pages. Database access uses native Cloudflare bindings and APIs. No ORM is used.

## Getting started
```
npm install
npm run dev
```

## Layout

- `src/`: the Svelte web app (the product).
- `api/`: the Cloudflare Worker (`api/src/`), its tests (`api/test/`), SQL migrations (`api/migrations/`) and `wrangler.jsonc`. Run Wrangler from this folder.
- `src/tauri/`: the Tauri 2 native shell, when native platforms are selected.

## How the app is put together

`src/main.js` mounts `src/gate/Gate.svelte` (the 18+ gate, terms and the legal bar), which shows `src/App.svelte` once an adult has accepted. `App.svelte` owns the session (`src/lib/session.svelte.js`) and shows the entry screen, then `src/shell/Hub.svelte`, with the full-screen chat (`src/Chat.svelte`) over both.

The hub is the navigation between sections. Each section is its own module and fills the hub's stage:

- **Meet**: `src/components/Discovery.svelte`, the carousel and Connect.
- **Callers**: `src/Callers.svelte`. A call both sides accepted opens the chat through `app.join()`.
- **Wall**: `src/Wall.svelte`.
- **Profile**: `src/Profile.svelte`, on the demo's on-device store (`src/shell/demoProfile.js`).
- **Fit**: `CompatPanel` from `src/compat/index.js`: favorites, the personality quiz and the optional intimacy questionnaire.
- **Album**: `src/Vault.svelte`, the locked album. Its matches are the simulated people the visitor liked.

Profile, Fit and Album exist only in demo mode. Demo matchmaking applies the visitor's compatibility answers, and only the ones they switched on for matching: people ruled out by either side's limits leave discovery, the rest are ordered by fit within the online and liked groups, and Connect picks the best fit. The screen shows a coarse band ("Good fit"), never a score or anyone's private answers.

## Architecture

This app is Cloudflare serverless. The deployment target depends on what it needs:

- **No data and no logins**: the static build is deployed to Cloudflare Pages. No Worker, D1 or R2.
- **Data or logins**: the app is served by Cloudflare Workers, with an API that connects to D1, R2 and other bindings. Web and native clients reach data only through that API.

## Branches

`master` is the only root branch. There is no `main` branch. Keep `master` as the GitHub default branch and the Cloudflare Pages production branch; all other work happens on feature branches merged into `master`.

## Environments

Never use production data in local development or staging. Native apps call Cloudflare APIs and never connect directly to D1.

**Static Pages app (no data, no logins)**: local and production only, no staging.

- **Local**: `npm run dev`, or `npm run build` and `npx vite preview` to check the production build.
- **Production**: Cloudflare Pages serves the static build. GitHub Actions deploys only from `master`; other branches are not deployed.

**Data app on Workers**: local, staging and production.

- **Local (your laptop)**: run the Worker and its API with `npx wrangler dev` from `api/`. Wrangler uses Miniflare to simulate Workers and D1. Local D1 uses a SQLite file under `api/.wrangler/state/`; it stays on your machine and is ignored by Git. Use SQL migrations and test data.
- **Staging / Preview (pull requests and testing)**: a staging Worker environment serves each branch push and same-repository pull request on its own Cloudflare Worker preview URL. All previews share a dedicated staging D1 database (and staging R2 bucket when used) with synthetic test data only; keep migrations additive and do not reset shared staging data.
- **Production (live users)**: the production Worker serves live traffic with a separate production D1 database and R2 buckets. GitHub Actions deploys production only from `master`.

Configure separate staging and production D1 and R2 bindings. Set a least-privilege Cloudflare API token and account ID as GitHub repository secrets; do not commit credentials. Fork pull requests cannot access deployment secrets and are not deployed.

### Demo deploy (current state)

`midnight.dogs.red` is a static demo for now. `wrangler.jsonc` in the repo root uploads `dist/` as Cloudflare static assets and nothing else: it has no Worker code and no bindings, so no request runs a Worker and no Durable Object, D1 database or R2 bucket is created. `/api/*` answers 404 there, so the UI must show its demo state without a backend. `public/_headers` sets the cache headers.

The build that goes there is demo-only. `.env.production` sets `VITE_DEMO_ONLY=true`, so every `npm run build` ships the demo alone: the entry screen has one way in (Launch demo), `src/shell/liveGateway.js` leaves live matchmaking (`src/live.js`) out of the bundle, and `src/gate/seal.js` refuses every network call. Vite stamps the result into `index.html` (`<meta name="midnight-build">`). A live build must set `VITE_DEMO_ONLY=false` on purpose.

- `npm run demo:check`: fails if `wrangler.jsonc` could upload Worker code or attach a backend resource, if `dist/` is not built, or if `dist/` is not a sealed demo-only build (no stamp, no network seal, or live matchmaking still in the bundle).
- `npm run demo:dry-run`: builds, runs the check, then `wrangler deploy --dry-run`. It needs no Cloudflare login and changes nothing.
- `npm run demo:deploy`: the same, then deploys. It needs `npx wrangler login` once, or `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in the environment. The first deploy creates the `midnight` Worker and the `midnight.dogs.red` custom domain.

`deploy-cloudflare.yml` runs the same steps on pushes to `master` only. Other branches and pull requests are not deployed. It needs `CLOUDFLARE_API_TOKEN` (Workers Scripts edit, plus Workers Routes and DNS edit on the `dogs.red` zone) and `CLOUDFLARE_ACCOUNT_ID` as GitHub repository secrets; without the token it builds and checks but skips the deploy.

Do not run `wrangler deploy` from `api/` while the site is demo-only: that deploys the backend below.

### Before the first backend deploy

`api/wrangler.jsonc` describes two Workers: `midnight` (production, on the `midnight.dogs.red` custom domain) and `midnight-preview` (staging, on workers.dev). Each owns its own `Lobby` Durable Object, so staging and production never share live users. Production reuses the name `midnight`, so its first deploy replaces the static demo on the same domain. When the backend goes live, bring back the staging (`wrangler deploy --env preview`, branch pushes and pull requests) and production (`wrangler deploy --env=""`, `master`) steps in `deploy-cloudflare.yml`, both run from `api/`.

Locally, run `npm install`, `npm run build`, then `npm run cloudflare:dev` to serve the build and the API on `http://127.0.0.1:8787`. `npm run dev` forwards `/api` to it, WebSockets included.

### Live matchmaking

`src/live.js` is the client transport and documents its contract at the top of the file. It opens one WebSocket to `/api/live`; the `Lobby` Durable Object (`api/src/lobby.js`) pairs strangers by modality and city, country or global scope, relays chat and WebRTC signaling between the two, and ends both sides when either leaves. Nothing is stored. `npm test` runs the matching rules; set `LIVE_ORIGIN=http://127.0.0.1:8787` to also run the end-to-end tests against a running Worker.

## Browser support
- **The app** runs on Chrome/Edge 99+, Firefox 97+ and Safari 15.4+. Vite lowers JS and CSS to these targets in `vite.config.js`.
- **Static fallback**: older browsers (down to Chrome 40) and visitors with JS off get the plain HTML page in `index.html`, styled by `src/styles/legacy-fallback.css`.

## Native apps (Tauri 2)

Selected targets: android, ios.

`npm run tauri:dev` runs the native shell in development. `npm run tauri:build` builds for the current host. Release artifacts are produced by the manually triggered **Build apps** GitHub Actions workflow, with each selected target built on a compatible runner.

## Earlier SDM planning

The [original Midnight and SDM planning notes](docs/sdm/README.md) preserve the early concept, roadmap, and task list. The current demo prioritizes online profiles and includes simulated conversations.
