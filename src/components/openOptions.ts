/** Sections of the Snapkey settings (options) page, addressed by URL hash. */
export const OPTIONS_SECTIONS = ["profile", "documents", "suggestions", "autofill", "linkedin", "macros", "about"] as const;
export type OptionsSection = (typeof OPTIONS_SECTIONS)[number];

/** storage.local key the popup writes so an already-open options tab jumps to the requested section. */
export const OPTIONS_SECTION_KEY = "snapkey:optionsSection";

/**
 * Open (or focus) the options page at a section. openOptionsPage() reuses an existing
 * tab but can't take a hash, so the target section is handed over through storage.
 */
export async function openOptions(section?: OptionsSection): Promise<void> {
  if (section) await chrome.storage.local.set({ [OPTIONS_SECTION_KEY]: section });
  await chrome.runtime.openOptionsPage();
}
