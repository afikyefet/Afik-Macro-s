# Snapkey

**Type less. Apply faster.** A Chrome extension for text macros, smart in-field suggestions and job-application autofill.

## Features

- **Macros**: save snippets and insert them from the suggestions overlay, the right-click menu, or `Ctrl+Space`.
  Variables: `{{date}}`, `{{time}}`, `{{datetime}}`, `{{timestamp}}`, `{{clipboard}}`.
- **You control when suggestions appear**: when a field gets focus, while typing (default), shortcut only, or off. Each site can be blocked separately.
- **Application autofill**: fills your profile into job forms automatically, after asking (default), or never. You can turn off individual fields, it never overwrites what you typed, and there's one-click Undo.
- **Resume auto-attach**: upload your resume and cover letter once and they're attached to application upload fields.
- **LinkedIn job filter**: on LinkedIn job search, dims (or hides) jobs that don't fit and badges the ones that do. It uses card rules (senior titles, promoted, viewed, blocked companies…), what the description says once you open a job (years of experience, must-have stack, Hebrew, clearance…) and, optionally, an LLM score against your profile. Saved search presets open LinkedIn with its own filters set. Viewed and applied jobs are also color-coded.

## LinkedIn job filter

**Privacy.** The filter only reads pages you open; it sends no requests to LinkedIn. Settings, profile, cached job details and your tracker stay in this browser (`chrome.storage.local`, keys starting with `lf:`). LLM scoring is off by default. When you turn it on, the listing text and your profile go to the Anthropic API with your own key. The key is stored locally and read only by the background service worker, never by the page script.

**When LinkedIn changes its markup** (the filter bar warns "LinkedIn layout changed"):

1. Every selector lives in `src/content/linkedin/selectors.ts`. Prefer `componentkey`, `data-*` and ARIA hooks over class names.
2. Save the page, sanitize it (drop classes, images, tracking params), put it in `tests/fixtures/linkedin/`, and add a parser test against it.
3. `docs/linkedin-filter/integration-notes.md` records what the live markup looked like last time.

**Search URL params** live in `src/utils/linkedinUrl.ts`; entries marked `verified: false` are unconfirmed. In a dev build (`npm run watch`), changing a filter in LinkedIn's own UI logs the URL params it changed to the console, so you can confirm or fix the map.

## Shortcuts

| Action | Default |
|---|---|
| Open suggestions in the current field | `Ctrl+Space` |
| Open suggestions (browser command) | `Ctrl+Shift+Space` (rebind at `chrome://extensions/shortcuts`) |

## Development

```sh
npm install
npm run build     # production build into dist/
npm run watch     # rebuild on change
```

Load `dist/` as an unpacked extension at `chrome://extensions` (Developer mode).

## Project layout

| Path | What |
|---|---|
| `src/brand/` | Design tokens (`tokens.ts` for in-page UI, `tokens.css` for extension pages) |
| `src/content/` | In-page features: suggestions overlay, career autofill, autofill chip/toast |
| `src/entries/popup`, `src/entries/options` | Extension UI |
| `src/entries/background` | Context menu, keyboard command relay |
| `src/utils/settings.ts` | All user settings (synced) |
| `src/utils/storage.ts` | Macros (local storage, migrated from sync) |
| `src/utils/resumeStore.ts` | Stored resume and cover letter files (local storage) |
| `src/content/linkedinJobs.ts`, `src/content/linkedin/` | LinkedIn job color-coding and filter: selectors, parsing, extraction, rules, in-page UI |
| `src/utils/linkedinFilter.ts` | Filter settings, profile and shared types (local storage) |
