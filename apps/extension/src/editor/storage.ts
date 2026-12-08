import { storedEditsSchema } from './state.js';
import type { EditDoc } from './state.js';
import { workflowLinkSchema } from './workflow-model.js';
import type { WorkflowLink } from './workflow-model.js';

/** Clé stable par URL d'image (hachée : les URL peuvent être longues ou contenir des jetons). */
export async function editsKey(imageUrl: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(imageUrl));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return `edits:${hex}`;
}

/** Corrections locales d'une image (chrome.storage.local) ; undefined si aucune ou si la valeur est invalide. */
export async function loadEdits(imageUrl: string): Promise<EditDoc | undefined> {
  const key = await editsKey(imageUrl);
  const raw = (await chrome.storage.local.get(key))[key] as unknown;
  const parsed = storedEditsSchema.safeParse(raw);
  return parsed.success && parsed.data.url === imageUrl ? { bubbles: parsed.data.bubbles } : undefined;
}

export async function saveEdits(imageUrl: string, doc: EditDoc): Promise<void> {
  const key = await editsKey(imageUrl);
  await chrome.storage.local.set({ [key]: { url: imageUrl, bubbles: doc.bubbles } });
}

/** Lien image -> page de série côté serveur (stocké à part des corrections de texte). */
export async function loadLink(imageUrl: string): Promise<WorkflowLink | undefined> {
  const key = (await editsKey(imageUrl)).replace(/^edits:/, 'workflow:');
  const parsed = workflowLinkSchema.safeParse((await chrome.storage.local.get(key))[key]);
  return parsed.success ? parsed.data : undefined;
}

export async function saveLink(imageUrl: string, link: WorkflowLink): Promise<void> {
  const key = (await editsKey(imageUrl)).replace(/^edits:/, 'workflow:');
  await chrome.storage.local.set({ [key]: link });
}

export async function clearEdits(imageUrl: string): Promise<void> {
  await chrome.storage.local.remove(await editsKey(imageUrl));
}
