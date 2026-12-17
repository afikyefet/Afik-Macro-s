import type { Macro, MacroStorage } from '../types/macro';
import { STORAGE_KEY } from '../types/macro';

/**
 * Macros live in chrome.storage.local: sync caps each item at 8 KB, which the
 * whole macro list quickly outgrows (saves then fail silently).
 * Legacy macros found in sync are migrated once on first read.
 */
let migration: Promise<void> | null = null;

function migrateFromSync(): Promise<void> {
  migration ??= (async () => {
    const local = await chrome.storage.local.get(STORAGE_KEY);
    if (local[STORAGE_KEY]) return;
    const sync = await chrome.storage.sync.get(STORAGE_KEY);
    const legacy = sync[STORAGE_KEY] as MacroStorage | undefined;
    if (legacy?.macros?.length) {
      await chrome.storage.local.set({ [STORAGE_KEY]: legacy });
    }
    await chrome.storage.sync.remove(STORAGE_KEY);
  })();
  return migration;
}

/** Persist the full macro list. Rejects (instead of failing silently) on quota/runtime errors. */
async function writeMacros(macros: Macro[]): Promise<void> {
  await migrateFromSync();
  await chrome.storage.local.set({ [STORAGE_KEY]: { macros } });
}

/**
 * Get all macros from storage
 */
export async function getAllMacros(): Promise<Macro[]> {
  await migrateFromSync();
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const storage = result[STORAGE_KEY] as MacroStorage | undefined;
  return storage?.macros || [];
}

/**
 * Save a macro to storage
 */
export async function saveMacro(macro: Macro): Promise<void> {
  const macros = await getAllMacros();
  const existingIndex = macros.findIndex((m) => m.id === macro.id);
  
  if (existingIndex >= 0) {
    macros[existingIndex] = macro;
  } else {
    macros.push(macro);
  }
  
  return writeMacros(macros);
}

/**
 * Delete a macro by ID
 */
export async function deleteMacro(id: string): Promise<void> {
  const macros = await getAllMacros();
  const filtered = macros.filter((m) => m.id !== id);
  
  return writeMacros(filtered);
}

/**
 * Get all unique tags from all macros
 */
export async function getAllTags(): Promise<string[]> {
  const macros = await getAllMacros();
  const tagSet = new Set<string>();
  macros.forEach((macro) => {
    macro.tags.forEach((tag) => tagSet.add(tag));
  });
  return Array.from(tagSet).sort();
}

/**
 * Create a new macro with generated ID
 */
export function createMacro(name: string, content: string, tags: string[] = []): Macro {
  return {
    id: `macro_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    name,
    content,
    tags,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    usageCount: 0,
    lastUsed: undefined,
  };
}

/**
 * Increment usage count and update last used timestamp
 */
export async function incrementMacroUsage(id: string): Promise<void> {
  const macros = await getAllMacros();
  const macro = macros.find((m) => m.id === id);
  
  if (macro) {
    macro.usageCount = (macro.usageCount || 0) + 1;
    macro.lastUsed = Date.now();
    await saveMacro(macro);
  }
}

/**
 * Track macro usage in a specific context
 */
export async function trackMacroContextUsage(
  macroId: string,
  contextKey: string,
  fieldType: string,
  domain: string
): Promise<void> {
  const macros = await getAllMacros();
  const macro = macros.find((m) => m.id === macroId);
  
  if (macro) {
    // Initialize context usage if needed
    if (!macro.contextUsage) {
      macro.contextUsage = {};
    }
    macro.contextUsage[contextKey] = (macro.contextUsage[contextKey] || 0) + 1;

    // Update field types
    if (!macro.fieldTypes) {
      macro.fieldTypes = [];
    }
    if (!macro.fieldTypes.includes(fieldType)) {
      macro.fieldTypes.push(fieldType);
    }

    // Update domains
    if (!macro.domains) {
      macro.domains = [];
    }
    if (!macro.domains.includes(domain)) {
      macro.domains.push(domain);
    }

    await saveMacro(macro);
  }
}

/**
 * Export all macros as JSON string
 */
export async function exportMacros(): Promise<string> {
  const macros = await getAllMacros();
  return JSON.stringify({ macros, exportedAt: Date.now() }, null, 2);
}

/**
 * Import macros from JSON string
 */
export async function importMacros(json: string, merge: boolean = true): Promise<number> {
  try {
    const data = JSON.parse(json);
    if (!data.macros || !Array.isArray(data.macros)) {
      throw new Error("Invalid macro data format");
    }

    const existingMacros = merge ? await getAllMacros() : [];
    const existingIds = new Set(existingMacros.map((m) => m.id));
    
    // Filter out duplicates if merging
    const newMacros = merge
      ? data.macros.filter((m: Macro) => !existingIds.has(m.id))
      : data.macros;

    // Generate new IDs for imported macros to avoid conflicts
    const importedMacros = newMacros.map((macro: Macro) => ({
      ...macro,
      id: `macro_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      createdAt: macro.createdAt || Date.now(),
      updatedAt: Date.now(),
      usageCount: macro.usageCount || 0,
    }));

    const allMacros = merge ? [...existingMacros, ...importedMacros] : importedMacros;

    await writeMacros(allMacros);
    return importedMacros.length;
  } catch (error) {
    console.error("Error importing macros:", error);
    throw error;
  }
}

