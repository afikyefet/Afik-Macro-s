# LinkedIn Smart Job Filter: integration notes (Phase 0)

Recon of the Snapkey repo (`master` @ 3544e88 plus uncommitted work), 2026-10-11.

## ⚠ Stop conditions (spec §0.2)

| Condition | Applies? | Detail |
|---|---|---|
| Extension is MV2 | No | MV3 (`manifest_version: 3`). |
| Adding linkedin.com `host_permissions` triggers a permission warning | No | `host_permissions: ["*://*/*"]` already covers linkedin.com **and** api.anthropic.com. No new warning. |
| **Extension already injects into linkedin.com** | **Yes** | The one content script matches `*://*/*` (all frames). The **uncommitted** `src/content/linkedinJobs.ts` already runs on LinkedIn job pages: it tints viewed/applied cards using its own `MutationObserver`, a `data-snapkey-job` attribute on `li[data-occludable-job-id]`, and the job history in `src/utils/jobHistory.ts`. See "Proposed resolution" below. |
| No test runner | No | Vitest 2 + jsdom, 99 tests passing. |

### Proposed resolution for the LinkedIn conflict

Don't add a second content script. Build the filter as an extension of the existing LinkedIn module:

- **One observer.** `linkedinJobs.ts` already has a debounced (200 ms) + throttled (500 ms) observer on `document.documentElement`. Every scan re-reads `location.href`, so SPA navigation already works without patching `history.pushState`. The filter runs inside the same scan.
- **One job-id source.** `jobIdFromHref` and `cardJobId` already exist. They move into the shared parser.
- **Reuse viewed/applied.** `JobCard.viewed` / `applied` = LinkedIn's badge (existing `readBadge`) OR Snapkey's job history. The history also covers occluded `<li>`s that LinkedIn hasn't rendered yet, so `hideViewed` / `hideApplied` work before a card has content.
- **They compose.** The tint sets `background-color` + `::before` on the `<li>`. Dim sets `opacity`, hide sets `display: none` via an `lf-*` attribute. Both coexist on the same node.
- **A second content-script entry scoped to `/jobs/*` would be wrong anyway.** LinkedIn moves from `/feed` to `/jobs` without a page load, and Chrome only injects content scripts on full loads.

**Before Phase 1:** the uncommitted highlight work (8 modified, 4 untracked files) should land as its own commit/PR so the filter PRs diff against it cleanly.

## Stack

| Item | Finding |
|---|---|
| Manifest | MV3, generated from `src/manifest.ts` |
| `permissions` | `storage`, `contextMenus`, `scripting`, `activeTab`, `unlimitedStorage` |
| `host_permissions` | `*://*/*` |
| `optional_host_permissions` | none |
| Build | Vite 5 + `@samrum/vite-plugin-web-extension` (CRXJS-like: the manifest lives in TS). The content script ships as a 112-byte loader that dynamic-imports its chunk, so **code splitting works**: the filter can be `import()`ed only on LinkedIn instead of shipping on every page and frame. |
| Language/UI | TypeScript (strict), React 18 for the popup and options page. In-page UI is **vanilla DOM in Shadow DOM**, not React (`autofillUi.ts` uses a closed root, `macroAutocomplete.ts` an open root). |
| Path alias | `~` → `src` |
| Entrypoints | background SW `src/entries/background/main.ts`; content script `src/entries/contentScript/primary/main.tsx` (`*://*/*`, `all_frames`), which calls `initializeAutocomplete`, `initializeCareerAutofill`, `initializeLinkedInJobs`; popup `src/entries/popup/`; options `src/entries/options/` (sections addressed by URL hash, a `linkedin` section already exists uncommitted). No side panel. |
| Storage | Raw `chrome.storage`, with one module per domain in `src/utils/` (`settings.ts` → sync key `settings`; `jobHistory.ts` → local `snapkey:linkedinJobs`; `storage.ts` → local macros; `careerProfile.ts` → sync). Each has `get` / `update` / `onChanged` and a `migrate()` for legacy keys. No IndexedDB, no idb/Dexie. |
| Messaging | Raw `chrome.runtime.onMessage` / `tabs.sendMessage` with string constants in an `as const` object (`CAREER_AUTOFILL_MESSAGES = { FILL_NOW: "careerAutofill:fillNow", … }`). No typed bus. |
| Styling | Plain CSS + brand tokens (`src/brand/tokens.css`/`.ts`, `--sk-*` vars), `sk-*` class prefix. |
| Tests | `npm test` → `vitest run --config tests/vitest.config.ts`, jsdom, flat `tests/*.test.ts`, HTML fixtures in `tests/fixtures/`. LinkedIn tests currently use inline HTML builders. No e2e. |
| Lint/format | No ESLint or Prettier config. Type gate is `npx tsc --noEmit` (passes; there is no npm script for it). |
| Commits | Conventional-ish (`feat: …`). Remote `origin` = github.com/afikyefet/Afik-Macro-s. |

## Module mapping (spec §4 → this repo)

The spec suggests ~30 files under `src/features/linkedin-filter/`. The repo keeps flat files per feature (`src/content/*.ts`, `src/utils/*.ts`), so the mapping groups small modules together:

| Spec module | Repo path |
|---|---|
| `index.ts`, `dom/observer.ts` | `src/content/linkedinJobs.ts` (existing; stays the single LinkedIn entry, lazily imports the filter) |
| `config/selectors.ts` | `src/content/linkedin/selectors.ts` (existing selector constants move here, per-layout arrays) |
| `core/job-id.ts`, `dom/page-detect.ts`, `dom/card-parser.ts`, `dom/detail-parser.ts`, `dom/health.ts` (counters) | `src/content/linkedin/parse.ts` |
| `extract/yoe.ts` | `src/content/linkedin/yoe.ts` |
| `extract/sections.ts`, `signals.ts`, `stack.ts` | `src/content/linkedin/extract.ts` |
| `filters/rules/*`, `filters/engine.ts` | `src/content/linkedin/rules.ts` (most rules are 1–5 lines) |
| `ui/in-page/*` (+ health banner) | `src/content/linkedin/filterUi.ts`: vanilla DOM, closed Shadow DOM like `autofillUi.ts` |
| `core/types.ts`, `config/defaults.ts`, `storage/settings.ts`, `storage/cache.ts`, `messaging.ts` | `src/utils/linkedinFilter.ts` (types, defaults, profile seed, get/update/onChanged, `migrate`, `LF_MESSAGES`) |
| `config/url-params.ts` | `src/utils/linkedinUrl.ts` (used by the options page and popup, not the content script) |
| `storage/tracker.ts` (Phase 6) | Decide in Phase 6. Recommendation: extend `jobHistory.ts` so "applied" has one source of truth. |
| `llm/*` (Phase 5) | `src/entries/background/llm.ts` |
| `ui/sidepanel/` | `src/entries/options/LinkedInSection.tsx` in the existing options "LinkedIn" section |
| `ui/popup/` | the existing LinkedIn row in `src/entries/popup/App.tsx` |
| `__fixtures__/linkedin/` | `tests/fixtures/linkedin/*.html` |
| tests | `tests/linkedinFilter.test.ts`, `tests/yoe.test.ts`, … |

## Deviations from the spec (need sign-off)

1. **Options page instead of a side panel.** The options page already has a LinkedIn section. A side panel needs the `sidePanel` permission, a new entry and a new page. Preset *launching* goes in the popup (`chrome.tabs.update` on the active tab needs no `tabs` permission). Preset *editing* goes in the options page.
2. **No IndexedDB.** Cache entries go in `chrome.storage.local` as one key per job (`lf:d:<jobId>`, with `extractedAt` for the 14-day TTL). This matches the rest of the repo, `unlimitedStorage` is already granted, and it needs no new dependency. Only extracted fields are stored, not the full description (~1 KB per job).
3. **No optional host permission step.** `*://*/*` already grants api.anthropic.com, so "request it when the user enables LLM" is a no-op.
4. **`lf:llmKey` is background-only by convention, not by the platform.** Content scripts can read `chrome.storage.local`. `setAccessLevel` applies to the whole storage area, so restricting it would break macros and job history in the content script. The Phase 5 acceptance check (grep the content bundle and the message payloads) is the real guard. The page itself can't reach the isolated world.
5. **Flatter layout and vanilla in-page UI** (see mapping above).
6. **Messages:** `LF_MESSAGES = { SCORE_JOB: "lf:scoreJob" }`, answered through `sendResponse`, which is the repo's pattern. A separate `LF_SCORE_RESULT` message isn't needed.
7. **Card badges insert a small Shadow DOM host into each card.** The existing module touches only attributes. LinkedIn may re-render and drop the host; the next scan re-adds it, keyed by jobId.

## Changes list

- **Manifest:** none for Phases 1–6. No new permissions, matches or entries.
- **Shared files touched:** `src/content/linkedinJobs.ts` (selectors moved out, lazy filter hook), `src/entries/options/App.tsx` + `LinkedInSection.tsx` (rules, profile, presets), `src/entries/popup/App.tsx` (master toggle, session counts, presets), `src/entries/background/main.ts` (Phase 5 message listener), `README.md` (feature section).
- **New storage keys:** `lf:settings` (local, with `schemaVersion`), `lf:profile` (local), `lf:llmKey` (local), `lf:d:<jobId>` (local cache). Existing keys (`settings`, `snapkey:linkedinJobs`, macros, career profile) are not changed.
- **New dependencies:** none.
- **npm script:** optionally add `"typecheck": "tsc --noEmit"` for the definition of done.

## Live check of LinkedIn's markup (2026-10-11, Afik's logged-in browser, read-only)

- **Classic search is being retired.** `/jobs/search/` shows the banner "We're gradually retiring classic job search starting in September". The new layout is the primary target; classic stays supported while it exists.
- **New layout cards** are `div[role=button][tabindex=0][componentkey="job-card-component-ref-<jobId>"]`, with a second element carrying the same key nested inside. There are no job links in the cards. The text lines, in order, are: title (inside `span[aria-hidden]`), company, location (with "(Hybrid)" / "(On-site)" / "(Remote)"), an insight ("Actively reviewing applicants", "2 connections work here", "2 school alumni work here"), then footer `<p>` lines: "Viewed" / "Applied" / "Saved", "Be an early applicant", "Easy Apply", separated by "·". The posted time appears twice: "Posted 2 days ago" for screen readers and "2 days ago" shown on screen. All 25 cards on a page were rendered; no occlusion was seen.
- **New layout detail pane** has no `h1`. Its sections carry keys: `JobMatchRef_<id>`, `JobDetails_AboutTheJob_<id>`, `JobDetails_AboutTheCompany_<id>`. The description loads a few seconds after the rest of the pane into `[componentkey^="JobDetails_AboutTheJob_"] [data-testid="expandable-text-box"]`, one `<p>` per paragraph. It is followed by "Requirements added by the job poster" and "• …" lines (e.g. "• 4+ years of work experience with Amazon Web Services (AWS)"). The top of the pane has the company and the title as `<a>`, then the location, "Reposted 21 minutes ago", "28 applicants", and "On-site" / "Full-time" / "Easy Apply" chips.
- **Classic layout:** the selectors in `selectors.ts` all matched (title strong, subtitle, metadata wrapper, footer state). The description is `#job-details` (`.jobs-box__html-content`, inside `article.jobs-description__container`) and also loads lazily. On this page, 7 of 25 `<li>`s were rendered and the rest occluded.
- Fixture: `tests/fixtures/linkedin/search-results.html` (sanitized; the description text is synthetic).

## Risks

- **Classic fixtures are hand-written** from the live structure. The new-layout fixture is a sanitized capture.
- **Hide mode vs. LinkedIn occlusion.** `display: none` on an occludable `<li>` stops LinkedIn from rendering it. That's fine once we know its verdict, but it is one reason to keep dim as the default.
- **Sync quota.** The tracker and cache would exceed `storage.sync` limits (8 KB per item, 100 KB total), so the `lf:*` keys stay local. Only the existing `settings` object syncs.

## Open questions (spec §12): recommended answers

1. **Hide or dim by default:** dim.
2. **Side panel or options page:** options page (deviation 1).
3. **Score on open or on click:** on click by default, with an "auto on open" toggle.
4. **`storage.sync` for settings/tracker:** no, local only (see sync-quota risk).
5. **Seed companies for the block list:** Afik's call. Nothing is seeded until a list is given.
