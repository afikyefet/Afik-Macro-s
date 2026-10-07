/**
 * Main autocomplete logic for smart macro suggestions
 */

import type { Macro } from '../types/macro';
import { getAllMacros, incrementMacroUsage } from '../utils/storage';
import { processMacroVariables } from '../utils/variables';
import { analyzeFieldContext, matchMacroToContext, fuzzyMatch } from '../utils/context';
import {
  DEFAULT_SETTINGS,
  getSettings,
  onSettingsChanged,
  isSiteBlocked,
  type ExtensionSettings,
} from '../utils/settings';

/** Message sent by the background worker when the "open-macro-suggestions" command fires. */
export const OPEN_SUGGESTIONS_MESSAGE = 'macro-manager:open-suggestions';

/** Attribute set by career autofill on fields it filled. */
const AUTOFILLED_ATTR = 'data-career-autofilled';

/** Input types that accept free text (password/number/date/file/hidden/etc. are skipped). */
const TEXT_INPUT_TYPES = new Set(['text', 'search', 'email', 'url', 'tel', '']);

const GLOBAL_KEY = '__macroManagerAutocomplete__';

interface AutocompleteState {
  active: boolean;
  currentElement: HTMLElement | null;
  query: string;
  suggestions: Macro[];
  selectedIndex: number;
  context: ReturnType<typeof analyzeFieldContext> | null;
  tabCompletionMatch: Macro | null;
}

type TextField = HTMLInputElement | HTMLTextAreaElement;

class MacroAutocomplete {
  private state: AutocompleteState = {
    active: false,
    currentElement: null,
    query: '',
    suggestions: [],
    selectedIndex: 0,
    context: null,
    tabCompletionMatch: null,
  };

  private macrosCache: Macro[] = [];
  private cacheTimestamp = 0;
  private readonly CACHE_DURATION = 5000; // 5 seconds
  private overlayContainer: HTMLElement | null = null;
  private inlineSuggestionContainer: HTMLElement | null = null;
  private inlineSuggestionContent: HTMLElement | null = null;
  private settings: ExtensionSettings = DEFAULT_SETTINGS;
  private isInserting = false; // Flag to prevent overlay closing during insertion
  private lastKeyTime = 0; // Time of the last printable keystroke in a field
  private composing = false; // IME composition in progress
  private focusTimeout: number | null = null; // Timeout to delay overlay on focus ("focus" mode)
  private focusToken = 0; // Guard against stale focus timeouts
  private isMinimized = false; // Whether overlay is minimized to icon
  private userExpandedForCurrentInput = false; // Track user expansion per input
  private openedExplicitly = false; // Overlay opened via shortcut/command
  private selectionTouched = false; // User navigated the list (arrows) since it opened
  private lastFocused: HTMLElement | null = null; // Last field that received focus
  private dismissed = new WeakSet<HTMLElement>(); // Fields where the user dismissed the overlay
  private repositionFrame: number | null = null;
  private readonly abort = new AbortController();
  private readonly cleanups: Array<() => void> = [];

  constructor() {
    this.injectStyles();
    this.loadMacros();
    this.setupEventListeners();
    this.setupStorageListeners();
    this.loadSettings();
  }

  /**
   * Remove every listener and DOM node owned by this instance
   */
  public destroy(): void {
    this.abort.abort();
    this.cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // Extension context may already be gone
      }
    });
    this.cleanups.length = 0;
    if (this.focusTimeout) clearTimeout(this.focusTimeout);
    if (this.repositionFrame) cancelAnimationFrame(this.repositionFrame);
    this.hideOverlay();
  }

  /**
   * Inject CSS styles into the page
   */
  private injectStyles(): void {
    // Check if styles already injected
    if (document.getElementById('macro-autocomplete-styles')) {
      return;
    }

    // Inject CSS as style tag (since overlay is in document body, not shadow DOM)
    const style = document.createElement('style');
    style.id = 'macro-autocomplete-styles';
    style.textContent = `
      .macro-suggestion-overlay {
        position: fixed;
        z-index: 999999;
        background: white;
        border: 1px solid #e0e0e0;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
        min-width: min(300px, calc(100vw - 16px));
        max-width: min(400px, calc(100vw - 16px));
        max-height: 400px;
        box-sizing: border-box;
        font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
        font-size: 14px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
      }
      .suggestion-header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        padding: 8px 12px;
        border-bottom: 1px solid #e0e0e0;
        background: #f8f9fa;
        flex-shrink: 0;
      }
      .suggestion-title {
        font-weight: 600;
        color: #333;
        font-size: 12px;
        text-transform: uppercase;
        letter-spacing: 0.5px;
      }
      .close-button {
        background: none;
        border: none;
        font-size: 20px;
        line-height: 1;
        cursor: pointer;
        color: #666;
        padding: 0;
        width: 20px;
        height: 20px;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: 4px;
      }
      .close-button:hover {
        background: #e0e0e0;
        color: #333;
      }
      .suggestion-list {
        overflow-y: auto;
        max-height: 350px;
        min-height: 0;
        flex: 1 1 auto;
      }
      .suggestion-item {
        padding: 10px 12px;
        cursor: pointer;
        border-bottom: 1px solid #f0f0f0;
        transition: background-color 0.15s;
      }
      .suggestion-item:hover,
      .suggestion-item.selected {
        background: #f0f7ff;
      }
      .suggestion-item:last-child {
        border-bottom: none;
      }
      .suggestion-name {
        font-weight: 600;
        color: #333;
        margin-bottom: 4px;
        font-size: 14px;
      }
      .suggestion-preview {
        color: #666;
        font-size: 12px;
        margin-bottom: 4px;
        line-height: 1.4;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .suggestion-tags {
        display: flex;
        gap: 4px;
        flex-wrap: wrap;
        margin-top: 4px;
      }
      .suggestion-tag {
        background: #e9ecef;
        color: #495057;
        padding: 2px 6px;
        border-radius: 3px;
        font-size: 10px;
        font-weight: 500;
      }
      .macro-suggestion-overlay.minimized {
        min-width: auto;
        max-width: none;
        max-height: none;
        background: transparent;
        border: none;
        box-shadow: none;
        padding: 0;
      }
      .minimized-icon {
        width: 32px;
        height: 32px;
        background: white;
        border: 1px solid #e0e0e0;
        border-radius: 50%;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        font-size: 18px;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.15);
        transition: all 0.2s ease;
      }
      .minimized-icon:hover {
        background: #f8f9fa;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
        transform: scale(1.1);
      }
      .macro-inline-suggestion {
        position: fixed;
        z-index: 999998;
        pointer-events: none;
        color: transparent;
        background: transparent;
        overflow: hidden;
        box-sizing: border-box;
      }
      .macro-inline-suggestion-content {
        white-space: pre;
      }
      .macro-inline-suggestion .ghost-base {
        color: transparent;
      }
      .macro-inline-suggestion .ghost-suffix {
        color: rgba(60, 60, 60, 0.4);
      }
      @media (prefers-color-scheme: dark) {
        .macro-suggestion-overlay {
          background: #2d2d2d;
          border-color: #404040;
          color: #e0e0e0;
        }
        .suggestion-header {
          background: #1f1f1f;
          border-bottom-color: #404040;
        }
        .suggestion-title {
          color: #e0e0e0;
        }
        .close-button {
          color: #999;
        }
        .close-button:hover {
          background: #404040;
          color: #e0e0e0;
        }
        .suggestion-item {
          border-bottom-color: #404040;
        }
        .suggestion-item:hover,
        .suggestion-item.selected {
          background: #1a3a5c;
        }
        .suggestion-name {
          color: #e0e0e0;
        }
        .suggestion-preview {
          color: #b0b0b0;
        }
        .suggestion-tag {
          background: #404040;
          color: #b0b0b0;
        }
        .macro-suggestion-overlay.minimized {
          background: transparent;
          border: none;
        }
        .minimized-icon {
          background: #2d2d2d;
          border-color: #404040;
          color: #e0e0e0;
        }
        .minimized-icon:hover {
          background: #404040;
        }
        .macro-inline-suggestion .ghost-suffix {
          color: rgba(224, 224, 224, 0.4);
        }
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  /**
   * Load settings from storage
   */
  private async loadSettings(): Promise<void> {
    try {
      this.applySettings(await getSettings());
    } catch (error) {
      console.error('Error loading settings:', error);
    }
  }

  private applySettings(settings: ExtensionSettings): void {
    this.settings = settings;
    if (!this.isEnabledForPage()) {
      this.hideOverlay();
    }
    if (!settings.inlineSuggestions) {
      this.state.tabCompletionMatch = null;
      this.clearInlineSuggestion();
    }
  }

  /** Autocomplete is usable at all on this page (shortcut included). */
  private isEnabledForPage(): boolean {
    return (
      this.settings.autocompleteTrigger !== 'off' &&
      !isSiteBlocked(this.settings.autocompleteBlockedSites ?? [])
    );
  }

  /** The overlay may open on its own (without an explicit shortcut) for this field. */
  private canAutoOpen(element: HTMLElement): boolean {
    return (
      this.isEnabledForPage() &&
      !this.dismissed.has(element) &&
      !element.hasAttribute(AUTOFILLED_ATTR)
    );
  }

  /**
   * Setup storage + message listeners (macros, settings, background command)
   */
  private setupStorageListeners(): void {
    const onStorage = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.macros) {
        this.loadMacros();
      }
    };
    chrome.storage.onChanged.addListener(onStorage);
    this.cleanups.push(() => chrome.storage.onChanged.removeListener(onStorage));

    this.cleanups.push(onSettingsChanged((settings) => this.applySettings(settings)));

    const onMessage = (message: unknown) => {
      if ((message as { type?: string } | null)?.type !== OPEN_SUGGESTIONS_MESSAGE) return;
      // The command is broadcast to every frame; only the focused one reacts
      if (!document.hasFocus()) return;
      const element = this.getDeepActiveElement();
      if (this.isEditableElement(element)) {
        this.openExplicitly(element);
      }
    };
    chrome.runtime.onMessage.addListener(onMessage);
    this.cleanups.push(() => chrome.runtime.onMessage.removeListener(onMessage));
  }

  /**
   * Load macros from storage
   */
  private async loadMacros(): Promise<void> {
    try {
      this.macrosCache = await getAllMacros();
      this.cacheTimestamp = Date.now();
    } catch (error) {
      console.error('Error loading macros:', error);
    }
  }

  /**
   * Get cached macros or refresh if needed
   */
  private async getMacros(): Promise<Macro[]> {
    const now = Date.now();
    if (now - this.cacheTimestamp > this.CACHE_DURATION) {
      await this.loadMacros();
    }
    return this.macrosCache;
  }

  /**
   * Add a document/window listener that is removed on destroy() and that
   * tears the instance down if the extension was reloaded (orphaned script).
   */
  private listen<K extends keyof DocumentEventMap>(
    target: Document | Window,
    type: K,
    handler: (e: DocumentEventMap[K]) => void,
    capture = false
  ): void {
    target.addEventListener(
      type,
      ((e: DocumentEventMap[K]) => {
        if (!chrome.runtime?.id) {
          this.destroy();
          return;
        }
        handler(e);
      }) as EventListener,
      { capture, signal: this.abort.signal }
    );
  }

  /**
   * Setup event listeners for input monitoring
   */
  private setupEventListeners(): void {
    this.listen(document, 'focusin', (e) => this.onFocusIn(e));
    this.listen(document, 'focusout', (e) => this.onFocusOut(e));
    this.listen(document, 'input', (e) => this.onInput(e), true);
    this.listen(document, 'keydown', (e) => this.onKeyDown(e), true);
    this.listen(document, 'compositionstart', () => {
      this.composing = true;
    }, true);
    this.listen(document, 'compositionend', () => {
      this.composing = false;
      this.lastKeyTime = Date.now();
    }, true);
    this.listen(document, 'mousedown', (e) => this.onPointerDownOutside(e), true);
    this.listen(window, 'resize', () => this.scheduleReposition());
    this.listen(window, 'scroll', () => this.scheduleReposition(), true);
  }

  /** Real event target, looking through open shadow roots. */
  private getEventTarget(e: Event): HTMLElement | null {
    const target = (e.composedPath?.()[0] ?? e.target) as EventTarget | null;
    return target instanceof HTMLElement ? target : null;
  }

  private getDeepActiveElement(): HTMLElement | null {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active instanceof HTMLElement ? active : null;
  }

  private isFocused(element: HTMLElement): boolean {
    return this.getDeepActiveElement() === element;
  }

  /**
   * Check if element is a free-text field we should assist with
   */
  private isEditableElement(element: EventTarget | null): element is HTMLElement {
    if (element instanceof HTMLInputElement) {
      return TEXT_INPUT_TYPES.has(element.type) && !element.readOnly && !element.disabled;
    }
    if (element instanceof HTMLTextAreaElement) {
      return !element.readOnly && !element.disabled;
    }
    return element instanceof HTMLElement && element.isContentEditable;
  }

  private isTextField(element: HTMLElement | null): element is TextField {
    return element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement;
  }

  /** Caret position; email/url-like inputs without selection API fall back to the end. */
  private getCaret(element: TextField): { start: number; end: number } {
    const start = element.selectionStart ?? element.value.length;
    return { start, end: element.selectionEnd ?? start };
  }

  private setCaret(element: TextField, position: number): void {
    try {
      element.selectionStart = element.selectionEnd = position;
    } catch {
      // Input type doesn't support selection (e.g. email)
    }
  }

  private fieldHasValue(element: HTMLElement): boolean {
    if (this.isTextField(element)) return element.value.length > 0;
    return (element.textContent ?? '').trim().length > 0;
  }

  /** Make `element` the tracked field, resetting per-field state. */
  private trackElement(element: HTMLElement): void {
    if (this.state.currentElement === element) return;
    this.hideOverlay();
    this.state.currentElement = element;
    this.state.context = analyzeFieldContext(element);
    this.state.query = '';
    this.isMinimized = false;
    this.userExpandedForCurrentInput = false;
  }

  private onFocusIn(e: FocusEvent): void {
    const target = this.getEventTarget(e);
    if (!this.isEditableElement(target)) return;

    // Focus returning to the same field (e.g. tab switch) is not a "refocus"
    const isRefocus = target !== this.lastFocused;
    this.lastFocused = target;
    if (isRefocus) {
      this.dismissed.delete(target);
    }
    this.trackElement(target);
    this.clearInlineSuggestion();

    if (this.focusTimeout) {
      clearTimeout(this.focusTimeout);
      this.focusTimeout = null;
    }
    if (this.settings.autocompleteTrigger === 'focus' && isRefocus) {
      this.scheduleFocusOpen(target);
    }
  }

  /**
   * "focus" mode: open after a short delay if the field is still focused and empty
   * (the delay lets browser autofill settle so we don't pop over filled fields)
   */
  private scheduleFocusOpen(element: HTMLElement): void {
    this.focusToken += 1;
    const token = this.focusToken;
    this.focusTimeout = window.setTimeout(() => {
      this.focusTimeout = null;
      if (this.focusToken !== token) return;
      if (this.state.currentElement !== element || !this.isFocused(element)) return;
      if (this.settings.autocompleteTrigger !== 'focus' || !this.canAutoOpen(element)) return;
      if (this.state.active || this.fieldHasValue(element)) return;
      this.updateSuggestions(false);
    }, 500);
  }

  private onFocusOut(e: FocusEvent): void {
    const target = this.getEventTarget(e);
    if (!target || target !== this.state.currentElement) return;
    if (this.focusTimeout) {
      clearTimeout(this.focusTimeout);
      this.focusTimeout = null;
    }
    // Delay so clicks on the overlay and insertion can complete
    setTimeout(() => {
      const element = this.state.currentElement;
      if (element && !this.isFocused(element) && !this.isInserting) {
        this.hideOverlay();
      }
    }, 200);
  }

  /** Was this input event produced by the user typing (not paste/autofill/script)? */
  private isHumanInput(e: Event): boolean {
    if (!e.isTrusted) return false;
    const inputType = (e as InputEvent).inputType ?? '';
    if (/^insertFrom|^insertReplacementText|^deleteByDrag|^history/.test(inputType)) {
      return false;
    }
    return this.composing || Date.now() - this.lastKeyTime < 1000;
  }

  private onInput(e: Event): void {
    if (this.isInserting) return;
    const target = this.getEventTarget(e);
    if (!this.isEditableElement(target)) return;
    if (!this.isEnabledForPage()) return;
    this.trackElement(target);

    const human = this.isHumanInput(e);
    this.state.query = this.getCurrentText(target);

    if (!human) {
      // Paste / autofill / programmatic change never opens or completes anything
      this.state.tabCompletionMatch = null;
      this.clearInlineSuggestion();
      if (this.state.active) this.updateSuggestions(this.openedExplicitly);
      return;
    }

    this.checkTabCompletion(this.state.query);

    if (this.state.active) {
      this.updateSuggestions(this.openedExplicitly);
      return;
    }
    if (!this.canAutoOpen(target)) return;

    const trigger = this.settings.autocompleteTrigger;
    if (trigger === 'focus') {
      this.updateSuggestions(false);
    } else if (
      trigger === 'typing' &&
      this.state.query.trim().length >= Math.max(1, this.settings.autocompleteMinChars)
    ) {
      this.updateSuggestions(false);
    }
  }

  private isShortcut(e: KeyboardEvent): boolean {
    return (
      e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey &&
      (e.code === 'Space' || e.key === ' ')
    );
  }

  private onKeyDown(e: KeyboardEvent): void {
    const target = this.getEventTarget(e);
    const inField = this.isEditableElement(target);

    if (inField && this.isShortcut(e) && this.isEnabledForPage()) {
      e.preventDefault();
      e.stopPropagation();
      if (this.state.active && this.state.currentElement === target) {
        this.hideOverlay();
      } else {
        this.openExplicitly(target);
      }
      return;
    }

    if (inField && !e.ctrlKey && !e.metaKey && !e.altKey &&
        (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete')) {
      this.lastKeyTime = Date.now();
    }

    if (!this.state.currentElement || target !== this.state.currentElement) return;

    if (this.state.active) {
      this.handleKeyDown(e);
    } else if (e.key === 'Tab' && !e.shiftKey && this.inlineSuggestionContainer && this.state.tabCompletionMatch) {
      e.preventDefault();
      this.insertMacro(this.state.tabCompletionMatch);
    }
  }

  /** Clicking anywhere other than the overlay or the field dismisses the overlay. */
  private onPointerDownOutside(e: MouseEvent): void {
    if (!this.state.active || this.isInserting) return;
    const target = this.getEventTarget(e);
    if (target && this.overlayContainer?.contains(target)) return;
    if (target && this.state.currentElement?.contains(target)) return;
    this.dismissOverlay();
  }

  /**
   * Open the overlay on explicit user request (Ctrl+Space / extension command)
   */
  private openExplicitly(element: HTMLElement): void {
    if (!this.isEnabledForPage()) return;
    this.trackElement(element);
    this.lastFocused = element;
    this.dismissed.delete(element);
    this.isMinimized = false;
    this.state.query = this.getCurrentText(element);
    this.updateSuggestions(true);
  }

  /**
   * Get current text from element
   */
  private getCurrentText(element: HTMLElement): string {
    if (this.isTextField(element)) {
      const value = element.value.substring(0, this.getCaret(element).start);
      // Extract last word or phrase
      const words = value.split(/\s+/);
      return words[words.length - 1] || '';
    }
    if (element.isContentEditable) {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const textNode = range.startContainer;
        if (textNode.nodeType === Node.TEXT_NODE) {
          const text = textNode.textContent || '';
          const beforeCursor = text.substring(0, range.startOffset);
          const words = beforeCursor.split(/\s+/);
          return words[words.length - 1] || '';
        }
      }
    }
    return '';
  }

  /**
   * Check for Tab completion match
   */
  private checkTabCompletion(query: string): void {
    const element = this.state.currentElement;
    if (
      !this.settings.inlineSuggestions ||
      !query || query.length < 2 ||
      (element && this.dismissed.has(element))
    ) {
      this.state.tabCompletionMatch = null;
      this.updateInlineSuggestion();
      return;
    }

    const match = this.macrosCache.find((macro) => {
      const nameMatch = fuzzyMatch(query, macro.name);
      return nameMatch >= 60; // Good match threshold
    });

    this.state.tabCompletionMatch = match || null;
    this.updateInlineSuggestion();
  }

  /**
   * Update suggestions based on current query and context.
   * `explicit` = user asked for the list, so fall back to most-used macros.
   */
  private async updateSuggestions(explicit: boolean): Promise<void> {
    const element = this.state.currentElement;
    if (!element) return;
    if (!explicit && this.dismissed.has(element)) return;

    const macros = await this.getMacros();
    // Field/focus may have changed while loading
    if (this.state.currentElement !== element) return;
    if (!explicit && !this.state.active && this.dismissed.has(element)) return;

    const query = this.state.query.toLowerCase().trim();

    // Typing mode: drop the overlay once the word is shorter than the threshold
    if (!explicit && query.length < Math.max(1, this.settings.autocompleteMinChars) &&
        this.settings.autocompleteTrigger === 'typing') {
      this.hideOverlay();
      return;
    }

    const filtered: Array<{ macro: Macro; score: number }> = [];
    const CONTEXT_THRESHOLD = 30; // Minimum score for empty query (requires strong context match)
    const MATCH_THRESHOLD = 20; // Minimum score for typed query

    for (const macro of macros) {
      let score = 0;

      // Text matching score
      if (query) {
        const nameMatch = fuzzyMatch(query, macro.name);
        const contentMatch = fuzzyMatch(query, macro.content);
        score += Math.max(nameMatch, contentMatch * 0.5);
      } else if (this.state.context) {
        // If no query, require strong context match (not just usage count)
        score = matchMacroToContext(macro, this.state.context);
        // Only boost with usage if we have a context match
        if (score > 0) {
          score += (macro.usageCount || 0) * 0.1;
        }
      }

      if (query) {
        // Context + usage boost (only if we have a query)
        if (this.state.context) {
          score += matchMacroToContext(macro, this.state.context) * 0.3;
        }
        score += (macro.usageCount || 0) * 0.05;
      }

      // Apply threshold based on query
      const threshold = query ? MATCH_THRESHOLD : CONTEXT_THRESHOLD;
      if (score > threshold) {
        filtered.push({ macro, score });
      }
    }

    // Sort by score and limit results
    filtered.sort((a, b) => b.score - a.score);
    let suggestions = filtered.slice(0, 5).map((item) => item.macro);

    // Explicit open with nothing typed: show the most-used macros
    if (explicit && suggestions.length === 0 && !query) {
      suggestions = [...macros]
        .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0))
        .slice(0, 5);
    }

    const prevIds = this.state.suggestions.map((m) => m.id).join('|');
    this.state.suggestions = suggestions;
    if (suggestions.map((m) => m.id).join('|') !== prevIds) {
      this.state.selectedIndex = 0;
      this.selectionTouched = false;
    }

    // Show/hide overlay
    if (suggestions.length > 0) {
      this.showOverlay(explicit);
    } else {
      this.hideOverlay();
    }
  }

  /**
   * Handle keyboard events while the overlay is open
   */
  private handleKeyDown(e: KeyboardEvent): void {
    if (!this.state.active) return;

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.dismissOverlay();
      return;
    }
    if (this.isMinimized) return;

    // Enter/Tab only accept when the user is clearly interacting with the list,
    // so typing-triggered suggestions never swallow a form submit or newline.
    const committed = this.openedExplicitly || this.selectionTouched;
    const selected = this.state.suggestions[this.state.selectedIndex];

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        this.selectionTouched = true;
        this.setSelectedIndex(Math.min(this.state.selectedIndex + 1, this.state.suggestions.length - 1));
        break;

      case 'ArrowUp':
        e.preventDefault();
        this.selectionTouched = true;
        this.setSelectedIndex(Math.max(this.state.selectedIndex - 1, 0));
        break;

      case 'Enter':
        if (committed && selected && !e.shiftKey) {
          e.preventDefault();
          e.stopPropagation();
          this.insertMacro(selected);
        } else {
          this.hideOverlay();
        }
        break;

      case 'Tab':
        if (e.shiftKey) break;
        if (this.inlineSuggestionContainer && this.state.tabCompletionMatch) {
          e.preventDefault();
          this.insertMacro(this.state.tabCompletionMatch);
        } else if (committed && selected) {
          e.preventDefault();
          this.insertMacro(selected);
        }
        break;
    }
  }

  /**
   * Insert macro into current element, replacing the word being typed
   */
  private async insertMacro(macro: Macro, elementOverride?: HTMLElement): Promise<void> {
    // Use provided element or fall back to currentElement
    const element = elementOverride || this.state.currentElement;
    if (!element) {
      return;
    }

    // Set flag to prevent overlay from closing during insertion
    this.isInserting = true;
    const query = this.state.query;

    try {
      const processedContent = await processMacroVariables(macro.content);

      if (this.isTextField(element)) {
        const value = element.value;
        const { start, end } = this.getCaret(element);
        const before = value.substring(0, start);
        const replaceFrom =
          query && before.toLowerCase().endsWith(query.toLowerCase()) ? start - query.length : start;

        element.value = value.substring(0, replaceFrom) + processedContent + value.substring(end);
        this.setCaret(element, replaceFrom + processedContent.length);

        element.dispatchEvent(new Event('input', { bubbles: true }));
        element.dispatchEvent(new Event('change', { bubbles: true }));
        element.focus();
      } else if (element.isContentEditable) {
        element.focus();
        const selection = window.getSelection();
        if (selection && selection.rangeCount > 0) {
          const range = selection.getRangeAt(0);
          const node = range.startContainer;
          if (
            query && range.collapsed && node.nodeType === Node.TEXT_NODE &&
            (node.textContent || '').substring(0, range.startOffset).toLowerCase().endsWith(query.toLowerCase())
          ) {
            // Select the typed word so it gets replaced
            range.setStart(node, range.startOffset - query.length);
            selection.removeAllRanges();
            selection.addRange(range);
          }
          // execCommand keeps undo history and works with rich editors
          if (!document.execCommand('insertText', false, processedContent)) {
            range.deleteContents();
            range.insertNode(document.createTextNode(processedContent));
            range.collapse(false);
            selection.removeAllRanges();
            selection.addRange(range);
            element.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }
      }

      // Track usage
      await incrementMacroUsage(macro.id);
      this.trackContextUsage(macro);

      this.hideOverlay();
    } catch (error) {
      console.error('Error inserting macro:', error);
    } finally {
      // Clear insertion flag
      this.isInserting = false;
      // Restore focus to the input element
      if (this.isTextField(element)) {
        element.focus();
      }
    }
  }

  /**
   * Track macro usage in context
   */
  private async trackContextUsage(macro: Macro): Promise<void> {
    if (!this.state.context) return;

    const contextKey = `${this.state.context.domain}:${this.state.context.fieldType}`;

    // Use storage utility to track context
    const { trackMacroContextUsage } = await import('../utils/storage');
    await trackMacroContextUsage(
      macro.id,
      contextKey,
      this.state.context.fieldType,
      this.state.context.domain
    );

    // Refresh cache
    await this.loadMacros();
  }

  /**
   * Show overlay with suggestions
   */
  private showOverlay(explicit: boolean): void {
    const element = this.state.currentElement;
    if (!element || !this.isFocused(element)) return;

    if (!this.state.active) {
      this.openedExplicitly = explicit;
    } else if (explicit) {
      this.openedExplicitly = true;
    }
    this.state.active = true;
    if (!this.userExpandedForCurrentInput && explicit) {
      this.isMinimized = false;
    }
    this.renderOverlay();
  }

  /**
   * Hide overlay
   */
  private hideOverlay(): void {
    this.state.active = false;
    this.state.tabCompletionMatch = null;
    this.openedExplicitly = false;
    this.selectionTouched = false;
    if (this.overlayContainer) {
      this.overlayContainer.remove();
      this.overlayContainer = null;
    }
    this.clearInlineSuggestion();
  }

  /**
   * Dismiss overlay for current input (Esc / close button / click away).
   * It stays closed on this field until refocus or an explicit shortcut.
   */
  private dismissOverlay(): void {
    if (this.state.currentElement) {
      this.dismissed.add(this.state.currentElement);
    }
    this.hideOverlay();
  }

  /**
   * Toggle minimized state
   */
  private toggleMinimize(): void {
    this.isMinimized = !this.isMinimized;
    if (!this.isMinimized) {
      this.userExpandedForCurrentInput = true;
    }
    if (this.state.active) {
      this.renderOverlay();
    }
  }

  private setSelectedIndex(index: number): void {
    this.state.selectedIndex = index;
    const list = this.overlayContainer?.querySelector('.suggestion-list') as HTMLElement | null;
    if (!list) return;
    Array.from(list.children).forEach((child, i) => {
      child.classList.toggle('selected', i === index);
    });
    // Keep the selected item visible without scrolling the page
    const item = list.children[index] as HTMLElement | undefined;
    if (item) {
      const top = item.offsetTop - list.offsetTop;
      if (top < list.scrollTop) {
        list.scrollTop = top;
      } else if (top + item.offsetHeight > list.scrollTop + list.clientHeight) {
        list.scrollTop = top + item.offsetHeight - list.clientHeight;
      }
    }
  }

  private scheduleReposition(): void {
    if (this.repositionFrame !== null) return;
    this.repositionFrame = requestAnimationFrame(() => {
      this.repositionFrame = null;
      this.updateInlineSuggestion();
      this.positionOverlay();
    });
  }

  /**
   * Place the overlay below the field, or above it when there is more room there.
   * Never covers the field and is clamped to the viewport.
   */
  private positionOverlay(): void {
    const element = this.state.currentElement;
    const overlay = this.overlayContainer;
    if (!element || !overlay) return;

    const MARGIN = 8;
    const GAP = 4;
    const rect = element.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;

    // Field scrolled out of view: hide until it comes back
    if (rect.bottom < 0 || rect.top > vh || (rect.width === 0 && rect.height === 0)) {
      overlay.style.visibility = 'hidden';
      return;
    }
    overlay.style.visibility = '';
    overlay.style.maxHeight = '';

    const natural = overlay.getBoundingClientRect();
    const spaceBelow = vh - rect.bottom - GAP - MARGIN;
    const spaceAbove = rect.top - GAP - MARGIN;
    const MIN_USEFUL = 80;

    let top: number;
    let height = natural.height;
    if (height <= spaceBelow || (spaceBelow >= spaceAbove && spaceBelow >= MIN_USEFUL)) {
      height = Math.min(height, spaceBelow);
      top = rect.bottom + GAP;
    } else if (spaceAbove >= MIN_USEFUL) {
      height = Math.min(height, spaceAbove);
      top = rect.top - GAP - height;
    } else {
      // Field fills the viewport: pin to the bottom edge
      height = Math.min(height, vh - 2 * MARGIN);
      top = vh - MARGIN - height;
    }
    if (height < natural.height) {
      overlay.style.maxHeight = `${Math.max(height, 40)}px`;
    }

    const left = Math.max(MARGIN, Math.min(rect.left, vw - natural.width - MARGIN));
    overlay.style.top = `${Math.max(MARGIN, top)}px`;
    overlay.style.left = `${left}px`;
  }

  /**
   * Render overlay using DOM
   */
  private renderOverlay(): void {
    // Remove existing overlay
    if (this.overlayContainer) {
      this.overlayContainer.remove();
    }

    // If minimized, render minimized icon
    if (this.isMinimized) {
      this.renderMinimizedOverlay();
      return;
    }

    // Create container
    this.overlayContainer = this.createOverlayContainer('macro-suggestion-overlay');

    // Header
    const header = document.createElement('div');
    header.className = 'suggestion-header';
    const title = document.createElement('span');
    title.className = 'suggestion-title';
    title.textContent = 'Macro Suggestions';

    const controls = document.createElement('div');
    controls.style.cssText = 'display: flex; gap: 8px; align-items: center;';

    // Minimize button
    const minimizeBtn = document.createElement('button');
    minimizeBtn.type = 'button';
    minimizeBtn.className = 'close-button';
    minimizeBtn.textContent = '−';
    minimizeBtn.title = 'Minimize';
    minimizeBtn.onclick = (e) => {
      e.stopPropagation();
      this.toggleMinimize();
    };

    // Close button
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'close-button';
    closeBtn.textContent = '×';
    closeBtn.title = 'Close (Esc) — Ctrl+Space to reopen';
    closeBtn.onclick = (e) => {
      e.stopPropagation();
      this.dismissOverlay();
    };

    controls.appendChild(minimizeBtn);
    controls.appendChild(closeBtn);
    header.appendChild(title);
    header.appendChild(controls);

    // List
    const list = document.createElement('div');
    list.className = 'suggestion-list';

    this.state.suggestions.forEach((macro, index) => {
      const item = document.createElement('div');
      item.className = `suggestion-item ${index === this.state.selectedIndex ? 'selected' : ''}`;
      item.onmouseenter = () => {
        if (this.state.selectedIndex !== index) this.setSelectedIndex(index);
      };
      // Use mousedown instead of click to fire before focusout
      item.onmousedown = (e) => {
        e.stopPropagation();
        e.preventDefault();
        // Store reference to element before async operation
        const elementToUse = this.state.currentElement;
        if (elementToUse) {
          // Use setTimeout to ensure mousedown completes before insertion
          setTimeout(() => {
            this.insertMacro(macro, elementToUse);
          }, 0);
        }
      };

      const name = document.createElement('div');
      name.className = 'suggestion-name';
      name.textContent = macro.name;

      const preview = document.createElement('div');
      preview.className = 'suggestion-preview';
      preview.textContent = macro.content.length > 50 ? `${macro.content.substring(0, 50)}...` : macro.content;

      item.appendChild(name);
      item.appendChild(preview);

      if (macro.tags.length > 0) {
        const tags = document.createElement('div');
        tags.className = 'suggestion-tags';
        macro.tags.slice(0, 2).forEach((tag) => {
          const tagEl = document.createElement('span');
          tagEl.className = 'suggestion-tag';
          tagEl.textContent = tag;
          tags.appendChild(tagEl);
        });
        item.appendChild(tags);
      }

      list.appendChild(item);
    });

    this.overlayContainer.appendChild(header);
    this.overlayContainer.appendChild(list);
    document.body.appendChild(this.overlayContainer);
    this.positionOverlay();
    this.setSelectedIndex(this.state.selectedIndex);
  }

  private createOverlayContainer(className: string): HTMLElement {
    const container = document.createElement('div');
    container.className = className;
    container.style.cssText = 'position: fixed; z-index: 999999; top: 0; left: 0;';
    // Keep focus in the field when interacting with the overlay
    container.addEventListener('mousedown', (e) => {
      e.preventDefault();
    });
    // Stop clicks inside overlay from bubbling to the page
    container.addEventListener('click', (e) => {
      e.stopPropagation();
    }, true);
    return container;
  }

  /**
   * Render minimized overlay (icon only)
   */
  private renderMinimizedOverlay(): void {
    this.overlayContainer = this.createOverlayContainer('macro-suggestion-overlay minimized');

    const icon = document.createElement('div');
    icon.className = 'minimized-icon';
    icon.textContent = 'M';
    icon.title = 'Click to expand macro suggestions';
    icon.onclick = (e) => {
      e.stopPropagation();
      this.toggleMinimize();
    };

    this.overlayContainer.appendChild(icon);
    document.body.appendChild(this.overlayContainer);
    this.positionOverlay();
  }

  /**
   * Update inline suggestion ghost text for input/textarea elements
   */
  private updateInlineSuggestion(): void {
    const element = this.state.currentElement;
    if (
      !this.settings.inlineSuggestions ||
      !this.isEnabledForPage() ||
      !this.isTextField(element) ||
      this.dismissed.has(element) ||
      !this.isFocused(element)
    ) {
      this.clearInlineSuggestion();
      return;
    }

    if (!this.state.tabCompletionMatch || !this.state.query) {
      this.clearInlineSuggestion();
      return;
    }

    const value = element.value;
    const { start, end } = this.getCaret(element);
    if (start !== end) {
      this.clearInlineSuggestion();
      return;
    }

    const textBeforeCursor = value.substring(0, start);
    const textAfterCursor = value.substring(end);
    const query = this.state.query;
    const queryStart = textBeforeCursor.length - query.length;
    if (queryStart < 0) {
      this.clearInlineSuggestion();
      return;
    }

    const macroContent = this.state.tabCompletionMatch.content;
    if (!macroContent.toLowerCase().startsWith(query.toLowerCase())) {
      this.clearInlineSuggestion();
      return;
    }

    const remainder = macroContent.substring(query.length);
    if (!remainder) {
      this.clearInlineSuggestion();
      return;
    }

    if (!this.inlineSuggestionContainer || !this.inlineSuggestionContent) {
      this.inlineSuggestionContainer = document.createElement('div');
      this.inlineSuggestionContainer.className = 'macro-inline-suggestion';
      this.inlineSuggestionContent = document.createElement('div');
      this.inlineSuggestionContent.className = 'macro-inline-suggestion-content';
      this.inlineSuggestionContainer.appendChild(this.inlineSuggestionContent);
      document.body.appendChild(this.inlineSuggestionContainer);
    }

    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    const isTextarea = element instanceof HTMLTextAreaElement;

    this.inlineSuggestionContainer.style.top = `${rect.top}px`;
    this.inlineSuggestionContainer.style.left = `${rect.left}px`;
    this.inlineSuggestionContainer.style.width = `${rect.width}px`;
    this.inlineSuggestionContainer.style.height = `${rect.height}px`;
    this.inlineSuggestionContainer.style.padding = style.padding;
    this.inlineSuggestionContainer.style.borderRadius = style.borderRadius;
    this.inlineSuggestionContainer.style.font = style.font;
    this.inlineSuggestionContainer.style.letterSpacing = style.letterSpacing;
    this.inlineSuggestionContainer.style.textAlign = style.textAlign;
    this.inlineSuggestionContainer.style.lineHeight = style.lineHeight;
    this.inlineSuggestionContainer.style.textTransform = style.textTransform;
    this.inlineSuggestionContainer.style.textIndent = style.textIndent;
    this.inlineSuggestionContainer.style.boxSizing = style.boxSizing;

    this.inlineSuggestionContent.style.whiteSpace = isTextarea ? 'pre-wrap' : 'pre';
    this.inlineSuggestionContent.style.wordBreak = isTextarea ? 'break-word' : 'normal';
    this.inlineSuggestionContent.style.transform = `translate(${-element.scrollLeft}px, ${-element.scrollTop}px)`;

    this.inlineSuggestionContent.textContent = '';
    const baseSpan = document.createElement('span');
    baseSpan.className = 'ghost-base';
    baseSpan.textContent = textBeforeCursor;
    const ghostSpan = document.createElement('span');
    ghostSpan.className = 'ghost-suffix';
    ghostSpan.textContent = remainder;
    const tailSpan = document.createElement('span');
    tailSpan.className = 'ghost-base';
    tailSpan.textContent = textAfterCursor;

    this.inlineSuggestionContent.appendChild(baseSpan);
    this.inlineSuggestionContent.appendChild(ghostSpan);
    this.inlineSuggestionContent.appendChild(tailSpan);
  }

  /**
   * Clear inline suggestion element
   */
  private clearInlineSuggestion(): void {
    if (this.inlineSuggestionContainer) {
      this.inlineSuggestionContainer.remove();
      this.inlineSuggestionContainer = null;
      this.inlineSuggestionContent = null;
    }
  }
}

// Initialize autocomplete (one instance per frame, even if the script is injected twice)
type AutocompleteWindow = Window & { [GLOBAL_KEY]?: MacroAutocomplete };

export function initializeAutocomplete(): void {
  const win = window as AutocompleteWindow;
  win[GLOBAL_KEY]?.destroy();
  win[GLOBAL_KEY] = new MacroAutocomplete();
}

export function getAutocompleteInstance(): MacroAutocomplete | null {
  return (window as AutocompleteWindow)[GLOBAL_KEY] ?? null;
}
