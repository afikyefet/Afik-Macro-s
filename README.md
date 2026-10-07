# Snapkey

**Type less. Apply faster.** A Chrome extension for text macros, smart in-field suggestions and job-application autofill.

## Features

- **Macros**: save snippets and insert them from the suggestions overlay, the right-click menu, or `Ctrl+Space`.
  Variables: `{{date}}`, `{{time}}`, `{{datetime}}`, `{{timestamp}}`, `{{clipboard}}`.
- **You control when suggestions appear**: when a field gets focus, while typing (default), shortcut only, or off. Each site can be blocked separately.
- **Application autofill**: fills your profile into job forms automatically, after asking (default), or never. You can turn off individual fields, it never overwrites what you typed, and there's one-click Undo.
- **Resume auto-attach**: upload your resume and cover letter once and they're attached to application upload fields.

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
