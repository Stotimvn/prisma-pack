# Prisma Pack («МУСОР ДРОП») — Fast Architecture Map

> Read this file first instead of scanning `index.html` (16.8k lines). Every subsystem, external module, and API route is indexed below with exact line ranges.

## 1. Tech Stack & Deployment
- **Frontend:** Vanilla ES Modules (`index.html` + `vendor/three.module.js` Three.js r170 + external UI modules). No build step.
- **Backend:** Vercel Serverless Functions (`api/*.js`, ESM `"type": "module"`) + Neon Postgres (`@neondatabase/serverless`).
- **Config:** `vercel.json` (immutable cache on `/vendor/`, `/art/`, `/sounds/`; `no-cache` on `/` and `/index.html`).

## 2. `index.html` Line Map (16,823 lines)

| Lines | Section |
| --- | --- |
| `1–36` | `<head>` boot script (theme, query flags, pack preloads), `ui/tokens.css`, `ui/social.css` |
| `37–5906` | Inline `<style>` (core layout, modals, 3D stage, HUD, duels arena) |
| `5907–5927` | External preview CSS (`packs.css`, `album.css`, `shop.css`, `upgrader.css`, `profile.css`) + `?pack-layout`/`?upgrade-layout` dev loader |
| `5928–6680` | `<body>` HTML markup (SVG defs, topbar, views: open/collection/shop/friends/duels/upgrade/account, modals, duel overlay) |
| `6681–6717` | ES module imports + `@bigbass` dev sandbox constants + `escapeHtml` |
| `6718–6841` | `SERIES_CONFIG` (s1, s2, s3) & pack inventory helpers |
| `6842–7205` | `CARDS_DECK`, `ART_URLS`, `ART_IMAGES`, `cardPreviewCache` (capped 120), `cardTextureCache` (capped 36 + `.dispose()`) |
| `7206–7837` | Core DOM refs, ambient bokeh, 2D FX Canvas engine (particles, confetti, coins) |
| `7838–8280` | Web Audio SFX engine (`SOUND_FILES`, EQ, stereo reverb, compressor, `playSFX`) |
| `8281–8570` | Three.js `Scene`, `WebGLRenderer`, `PerspectiveCamera`, PMREM studio lighting |
| `8571–9665` | Procedural 2D→CanvasTexture card art, wear/float overlay, popout, card-back & roughness/etch maps |
| `9666–10262` | 3D Pack mesh, `loadCustomPackSkin()` (disposes old textures), foil tear deformation (`deformFoilTear`) |
| `10263–10665` | 3D Card mesh, GLSL holo/wear shaders, lazy-loaded `nyFrameMat` (`art/ny-frame.png`), Series 03 3D snow/sparks, god-rays |
| `10666–11371` | Pack opening state machine, pity/odds, `rollCardModifiers`, pointer input, `getCachedCardTextures`, batch reveal |
| `11372–11711` | `isRenderActive()` (pauses on hidden / non-open tab / `auth-booting` / open `duelOverlay`), `animate()` rAF loop, rAF-throttled `resize` |
| `11712–12733` | Tabs, Shop mount, Craft modal, Showcase picker, Album mount (`mountAlbum`), nav glider |
| `12734–13188` | Free-pack 2h timer (`syncPassiveRefill`), Daily Streak (1–7) modal & countdown |
| `13189–13830` | Upgrader tab (wheel physics, target presets, owned/target grids, cashback) |
| `13831–14535` | Theme toggle, Account/Auth (login/register/logout), Profile, Avatar, Referral `?ref=` |
| `14536–15559` | Friends, Requests, Leaderboard, Daily duplicate gift, `@bigbass` Dev menu, `loadInitialSession()` |
| `15560–16416` | Live PvP Duels («Три карты» arena, in-flight guarded 1.2s polling with diff-check, 5s invite polling) |
| `16417–16640` | Friend notifications (popover, toasts, 8s polling) |
| `16641–16822` | Gentle snow canvas (`initGentleSnow`), ambient holiday music, duel cooldown ticker |

## 3. External Frontend Modules

| Path | Role |
| --- | --- |
| `ui/tokens.css` | Shared design tokens (`--ui-*`) and reduced transitions |
| `ui/social.css` | Friends hub (`#friends-main`) & Duels dashboard (`#duels-preview`) styles |
| `ui/duels.js` | `createDuelDashboard` — Duels stats, H2H, opponent list, history dialog |
| `packs-preview/packs.js`, `packs.css` | Pack opening console (`#pk-console`), series switcher, odds, batch selector |
| `album-preview/album.js`, `album.css` | `mountAlbum` — Collection binder, filters, card popover, 3D inspect, delete mode |
| `shop-preview/shop.js`, `shop.css` | `createShop` — Pack store grid (Series 01–04) & purchase flow |
| `upgrader-preview/layout.js`, `copy.js`, `upgrader.css` | `renderUpgradeLayout` & `upgradeCopy` — Upgrader shell & styles |
| `profile-preview/profile.css` | Profile studio (`#profile-box`) & Daily streak modal (`#daily-modal`) styles |

## 4. Backend API (`api/`)

| Endpoint | Methods & Actions | Notes |
| --- | --- | --- |
| `api/_lib/db.js` | Shared DB & helpers | Single-flight `ensureSchema()`, `getAuthUser()` (full + pack refill), `getAuthUserLight()` (fast auth for polls), duel math, pack normalization |
| `api/auth.js` | `GET`; `POST` `register`, `login`, `logout`, `reset-password` | Session cookies (`prisma_session`), `globalOpenedPacks`, `serverGameDay` |
| `api/progress.js` | `POST` | Optimistic-locked (`progressVersion`) save of coins, packs, cards, pity, upgradeRating, craftUsage, showcase, duelLockedIds, dropEvents |
| `api/profile.js` | `POST` `update-profile`, `update-showcase`, `update-duel-locks`, `claim-daily`, `change-password`, `regenerate-recovery` | Profile & daily streak mutations |
| `api/friends.js` | `GET` (`?username=` or lists); `POST` `add`, `accept`, `decline`, `remove`, `gift-card` | Parallel `Promise.all` for friends/incoming/outgoing |
| `api/duel.js` | `GET` (`?mode=stats`, `?mode=invites`, `?id=`); `POST` `invite`, `rematch`, `accept`, `decline`, `cancel`, `stake`, `commit`, `next_round`, `surrender`, `timeout` | Uses `getAuthUserLight` on `GET`; 30s throttled stale-duel cleanup |
| `api/leaderboard.js` | `GET` | Top 50 players, last 15 `drop_events`, `globalOpenedPacks` (parallel `Promise.all`) |
| `api/notifications.js` | `GET`; `POST` `read-all`, `read` | Uses `getAuthUserLight`; filters out `duel_result`, `duel_decline`, `duel_rematch` |
| `api/coin-history.js` | `GET ?username=` | Admin-only (`@bigbass`) coin audit log |

## 5. Assets & Dev Scratch
- `art/` (50 files): All card arts (Series 01–03), pack fronts/backs, backgrounds, `ny-frame.png` (lazy-loaded only for Series 03), `christmas-fireplace.mp3` (`preload="none"`).
- `sounds/` (13 active SFX + `README.md`): Loaded on first user interaction via `SOUND_FILES`.
- `local-preview/` (untracked in git): Local dev prototypes (`holo-lab.html`, `foil-gallery.html`, `pack-upgrade.html`, `*-local.css`). Not part of production deploy.
