import browser from "webextension-polyfill";
import { STORAGE_KEY } from "../../types/macro";
import { getAllMacros, incrementMacroUsage } from "../../utils/storage";
import { processMacroVariables } from "../../utils/variables";
import { handleScoreJob, isScoreJobRequest } from "./llm";
import { appliedSyncItems, enqueueSync, JT_MESSAGES, syncJobTracker } from "../../utils/jobTracker";
import { getTracker, TRACKER_KEY, type Tracker } from "../../utils/linkedinTracker";

const CONTEXT_MENU_PARENT_ID = "macro-manager-parent";

/**
 * Create or update the context menu with all macros
 */
async function updateContextMenu() {
  // Remove existing menu items
  try {
    await browser.contextMenus.removeAll();
  } catch (error) {
    console.error("Error removing context menu items:", error);
  }

  // Create parent menu item
  browser.contextMenus.create({
    id: CONTEXT_MENU_PARENT_ID,
    title: "Snapkey",
    contexts: ["editable"],
  });

  // Get all macros and create menu items
  const macros = await getAllMacros();

  macros.forEach((macro) => {
    browser.contextMenus.create({
      id: macro.id,
      title: macro.name,
      parentId: CONTEXT_MENU_PARENT_ID,
      contexts: ["editable"],
    });
  });
}

/**
 * Function to insert text at cursor (will be injected into page)
 */
function insertTextAtCursor(text: string): void {
  const activeElement = document.activeElement as HTMLElement;

  if (!activeElement) {
    console.error("No active element found");
    return;
  }

  // Handle input and textarea elements
  if (activeElement instanceof HTMLInputElement || activeElement instanceof HTMLTextAreaElement) {
    const start = activeElement.selectionStart || 0;
    const end = activeElement.selectionEnd || 0;
    const value = activeElement.value;

    activeElement.value = value.substring(0, start) + text + value.substring(end);
    activeElement.selectionStart = activeElement.selectionEnd = start + text.length;

    // Trigger input event for React and other frameworks
    activeElement.dispatchEvent(new Event("input", { bubbles: true }));
    activeElement.dispatchEvent(new Event("change", { bubbles: true }));

    activeElement.focus();
    return;
  }

  // Handle contenteditable elements
  if (activeElement.isContentEditable) {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) {
      // If no selection, append to the end
      activeElement.textContent = (activeElement.textContent || "") + text;
    } else {
      const range = selection.getRangeAt(0);
      range.deleteContents();
      const textNode = document.createTextNode(text);
      range.insertNode(textNode);

      // Move cursor after inserted text
      range.setStartAfter(textNode);
      range.collapse(true);
      selection.removeAllRanges();
      selection.addRange(range);
    }

    // Trigger input event
    activeElement.dispatchEvent(new Event("input", { bubbles: true }));
    return;
  }

  console.error("Active element is not editable");
}

/**
 * Handle context menu clicks
 */
browser.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) {
    console.error("No tab ID available");
    return;
  }

  // Check if clicked item is a macro (not the parent)
  if (info.menuItemId !== CONTEXT_MENU_PARENT_ID) {
    const macros = await getAllMacros();
    const macro = macros.find((m) => m.id === info.menuItemId);

    if (macro) {
      try {
        // Process variables in macro content
        const processedContent = await processMacroVariables(macro.content);

        // Inject and execute the insert function
        await browser.scripting.executeScript({
          target: { tabId: tab.id },
          func: insertTextAtCursor,
          args: [processedContent],
        });

        // Track usage
        await incrementMacroUsage(macro.id);
      } catch (error) {
        console.error("Error inserting macro:", error);
      }
    }
  }
});

/**
 * Keyboard command: ask the focused tab to open the macro suggestion overlay.
 * Sent to all frames; the content script in the focused frame handles it.
 */
const OPEN_SUGGESTIONS_MESSAGE = "macro-manager:open-suggestions";

browser.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "open-macro-suggestions") return;
  try {
    const tabId =
      tab?.id ?? (await browser.tabs.query({ active: true, currentWindow: true }))[0]?.id;
    if (tabId === undefined) return;
    await browser.tabs.sendMessage(tabId, { type: OPEN_SUGGESTIONS_MESSAGE });
  } catch {
    // No content script in this tab (e.g. chrome:// pages or the Web Store)
  }
});

/**
 * LinkedIn filter: score a job with the LLM. Only this extension's own content scripts may ask;
 * the answer never contains the API key.
 */
browser.runtime.onMessage.addListener((message: unknown, sender) => {
  if (sender.id !== browser.runtime.id || !isScoreJobRequest(message)) return;
  return handleScoreJob(message);
});

/**
 * Job Tracker sync. A LinkedIn jobs tab asks for a pull when it opens and every 10 minutes while open;
 * "Import all applied jobs" asks to send every applied job. Status changes to applied are queued as they happen.
 */
browser.runtime.onMessage.addListener((message: unknown, sender) => {
  const type = (message as { type?: unknown } | null)?.type;
  if (sender.id !== browser.runtime.id) return;
  if (type === JT_MESSAGES.PULL) syncJobTracker().catch(() => undefined);
  if (type === JT_MESSAGES.PUSH_ALL)
    getTracker()
      .then((tracker) => enqueueSync(appliedSyncItems({}, tracker)))
      .then(syncJobTracker)
      .catch((error) => console.error("Snapkey: Job Tracker push failed:", error));
});

/** Batches a burst of tracker writes (an import writes one job at a time) into one request. */
let flushTimer: ReturnType<typeof setTimeout> | undefined;

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !changes[TRACKER_KEY]) return;
  const before = (changes[TRACKER_KEY].oldValue as Tracker | undefined) ?? {};
  const after = (changes[TRACKER_KEY].newValue as Tracker | undefined) ?? {};
  const items = appliedSyncItems(before, after);
  if (!items.length) return;
  enqueueSync(items)
    .then(() => {
      clearTimeout(flushTimer);
      flushTimer = setTimeout(() => syncJobTracker().catch(() => undefined), 3000);
    })
    .catch((error) => console.error("Snapkey: failed to queue Job Tracker sync:", error));
});

/**
 * Initialize context menu on install
 */
browser.runtime.onInstalled.addListener(() => {
  console.log("Extension installed");
  updateContextMenu();
});

/**
 * Update context menu when storage changes
 */
browser.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes[STORAGE_KEY]) {
    console.log("Macros changed, updating context menu");
    updateContextMenu();
  }
});

/**
 * Update context menu on startup (in case it was missed)
 */
browser.runtime.onStartup.addListener(() => {
  console.log("Extension started");
  updateContextMenu();
});

// Initial context menu creation
updateContextMenu();
