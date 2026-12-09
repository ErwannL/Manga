import { storedEditsSchema } from './state.js';
import type { EditDoc } from './state.js';
import { z } from 'zod';
import { workflowLinkSchema } from './workflow-model.js';
import type { WorkflowLink } from './workflow-model.js';

const EDITS_PREFIX = 'edits:';
const LINK_PREFIX = 'workflow:';
const REVIEW_PREFIX = 'review:';

/** Plafond d'entrées par type (corrections, liens) dans chrome.storage.local ; au-delà, les plus anciennes sont supprimées. */
export const MAX_EDIT_ENTRIES = 200;

/**
 * Empreinte SHA-256 de l'URL d'image : seule trace de l'URL dans le stockage (jamais l'URL en clair, qui serait
 * un historique de lecture ; les URL peuvent aussi être longues ou contenir des jetons).
 */
async function urlHash(imageUrl: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(imageUrl));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function editsKey(imageUrl: string): Promise<string> {
  return `${EDITS_PREFIX}${await urlHash(imageUrl)}`;
}

const linkKey = async (imageUrl: string): Promise<string> => `${LINK_PREFIX}${await urlHash(imageUrl)}`;

const validatedSchema = z.object({ validated: z.record(z.string(), z.string().max(5000)) });

const savedAtOf = (v: unknown): number => {
  const t = (v as { savedAt?: unknown } | null | undefined)?.savedAt;
  return typeof t === 'number' ? t : 0; // sans date (ancien format) : considérée comme la plus ancienne
};

/** Supprime les entrées les plus anciennes d'un préfixe au-delà du plafond (l'entrée `keep` est conservée). */
async function evictOldest(prefix: string, keep: string, max: number): Promise<void> {
  const all = await chrome.storage.local.get(null);
  const entries = Object.keys(all).filter((k) => k.startsWith(prefix));
  if (entries.length <= max) return;
  const sorted = entries.filter((k) => k !== keep).sort((a, b) => savedAtOf(all[a]) - savedAtOf(all[b]));
  await chrome.storage.local.remove(sorted.slice(0, entries.length - max));
}

/** Corrections locales d'une image (chrome.storage.local) ; undefined si aucune ou si la valeur est invalide. */
export async function loadEdits(imageUrl: string): Promise<EditDoc | undefined> {
  const key = await editsKey(imageUrl);
  const raw = (await chrome.storage.local.get(key))[key] as unknown;
  const parsed = storedEditsSchema.safeParse(raw);
  if (!parsed.success) return undefined;
  if (raw !== null && typeof raw === 'object' && 'url' in raw) {
    // Entrée d'avant la correction A1 : on la réécrit sans l'URL en clair.
    await chrome.storage.local.set({ [key]: { bubbles: parsed.data.bubbles, savedAt: Date.now() } });
  }
  return { bubbles: parsed.data.bubbles };
}

export async function saveEdits(imageUrl: string, doc: EditDoc, now: number = Date.now()): Promise<void> {
  const key = await editsKey(imageUrl);
  await chrome.storage.local.set({ [key]: { bubbles: doc.bubbles, savedAt: now } });
  await evictOldest(EDITS_PREFIX, key, MAX_EDIT_ENTRIES);
}

/** Lien image -> page de série côté serveur (stocké à part des corrections de texte). */
export async function loadLink(imageUrl: string): Promise<WorkflowLink | undefined> {
  const key = await linkKey(imageUrl);
  const parsed = workflowLinkSchema.safeParse((await chrome.storage.local.get(key))[key]);
  return parsed.success ? parsed.data : undefined;
}

export async function saveLink(imageUrl: string, link: WorkflowLink, now: number = Date.now()): Promise<void> {
  const key = await linkKey(imageUrl);
  await chrome.storage.local.set({ [key]: { ...link, savedAt: now } });
  await evictOldest(LINK_PREFIX, key, MAX_EDIT_ENTRIES);
}

/** Validations de bulles faites localement : identifiant de bulle -> texte validé (une modification du texte retire la validation). */
export async function loadValidated(imageUrl: string): Promise<Record<string, string>> {
  const key = `${REVIEW_PREFIX}${await urlHash(imageUrl)}`;
  const parsed = validatedSchema.safeParse((await chrome.storage.local.get(key))[key]);
  return parsed.success ? parsed.data.validated : {};
}

export async function saveValidated(imageUrl: string, validated: Record<string, string>, now: number = Date.now()): Promise<void> {
  const key = `${REVIEW_PREFIX}${await urlHash(imageUrl)}`;
  await chrome.storage.local.set({ [key]: { validated, savedAt: now } });
  await evictOldest(REVIEW_PREFIX, key, MAX_EDIT_ENTRIES);
}

export async function clearEdits(imageUrl: string): Promise<void> {
  await chrome.storage.local.remove([await editsKey(imageUrl), `${REVIEW_PREFIX}${await urlHash(imageUrl)}`]);
}

/** Efface toutes les corrections et tous les liens de l'éditeur (« Vider le cache », déconnexion). */
export async function clearAllEditorData(): Promise<void> {
  const all = await chrome.storage.local.get(null);
  const keys = Object.keys(all).filter((k) => k.startsWith(EDITS_PREFIX) || k.startsWith(LINK_PREFIX) || k.startsWith(REVIEW_PREFIX));
  if (keys.length > 0) await chrome.storage.local.remove(keys);
}
