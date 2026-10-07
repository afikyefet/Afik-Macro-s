/**
 * Stored application documents (resume, cover letter).
 * Kept in chrome.storage.local (not sync) because files exceed sync quotas.
 */

export type DocumentSlot = "resume" | "coverLetter";

export interface StoredDocument {
  name: string;
  type: string; // MIME type, e.g. application/pdf
  size: number; // bytes
  dataUrl: string; // base64 data: URL
  updatedAt: number;
}

export const DOCUMENTS_KEY = "careerDocuments";
/** Hard cap so a stray upload can't bloat storage. */
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const ACCEPTED_DOCUMENT_TYPES = ".pdf,.doc,.docx,.txt,.rtf,.odt";

type DocumentMap = Partial<Record<DocumentSlot, StoredDocument>>;

async function getAll(): Promise<DocumentMap> {
  const raw = await chrome.storage.local.get(DOCUMENTS_KEY);
  return (raw[DOCUMENTS_KEY] as DocumentMap | undefined) ?? {};
}

export async function getDocument(slot: DocumentSlot): Promise<StoredDocument | null> {
  return (await getAll())[slot] ?? null;
}

export async function saveDocument(slot: DocumentSlot, file: File): Promise<StoredDocument> {
  if (file.size > MAX_DOCUMENT_BYTES) {
    throw new Error(`File is too large (max ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB)`);
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  const doc: StoredDocument = {
    name: file.name,
    type: file.type || "application/octet-stream",
    size: file.size,
    dataUrl,
    updatedAt: Date.now(),
  };
  await chrome.storage.local.set({ [DOCUMENTS_KEY]: { ...(await getAll()), [slot]: doc } });
  return doc;
}

export async function removeDocument(slot: DocumentSlot): Promise<void> {
  const all = await getAll();
  delete all[slot];
  await chrome.storage.local.set({ [DOCUMENTS_KEY]: all });
}

/** Rebuild a real File object (for attaching to <input type=file>). */
export function documentToFile(doc: StoredDocument): File {
  const [, base64 = ""] = doc.dataUrl.split(",");
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  return new File([bytes], doc.name, { type: doc.type, lastModified: doc.updatedAt });
}

export function onDocumentsChanged(cb: (docs: DocumentMap) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area !== "local" || !changes[DOCUMENTS_KEY]) return;
    cb((changes[DOCUMENTS_KEY].newValue as DocumentMap | undefined) ?? {});
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
