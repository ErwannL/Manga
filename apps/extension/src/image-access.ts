/**
 * Accès aux images de la page. Beaucoup de sites servent leurs images depuis un autre domaine, que la page elle-même n'a
 * pas le droit de relire. Sans autorisation, il ne reste que la lecture à l'écran : lente (2 captures par seconde), et la
 * page apparaît par instants derrière le bandeau. L'extension demande donc, au clic, l'accès à ce seul domaine d'images
 * (jamais à tous les sites). Un refus n'empêche rien : la lecture à l'écran prend le relais.
 */

/** Traduction demandée juste avant la question du navigateur, qui peut fermer la popup : le service worker la reprend. */
export const PENDING_BATCH_KEY = 'pendingBatch';
export const PENDING_BATCH_TTL_MS = 60_000;
export interface PendingBatch {
  tabId: number;
  at: number;
}

/** Domaines déjà demandés depuis l'ouverture du navigateur : une seule question par domaine, même après un refus. */
const ASKED_KEY = 'imageAccessAsked';

/**
 * Exécutée dans la page (chrome.scripting) : origines des grandes images que la page ne peut pas relire elle-même.
 * Autonome : aucune référence à ce module. Une seule image est essayée par origine.
 */
export async function unreadableImageOrigins(): Promise<string[]> {
  const samples = new Map<string, string>();
  for (const img of Array.from(document.images)) {
    const box = img.getBoundingClientRect();
    if (box.width < 150 || box.height < 150) continue;
    try {
      const url = new URL(img.currentSrc || img.src);
      if (url.protocol === 'https:' && url.origin !== location.origin && !samples.has(url.origin)) samples.set(url.origin, url.href);
    } catch {
      /* image sans adresse */
    }
  }
  const checks = [...samples].slice(0, 4).map(async ([origin, src]) => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 2500);
    try {
      const readable = (await fetch(src, { signal: abort.signal })).ok;
      return readable ? undefined : origin;
    } catch {
      return origin;
    } finally {
      clearTimeout(timer);
      abort.abort(); // les en-têtes suffisent
    }
  });
  return (await Promise.all(checks)).filter((o) => o !== undefined);
}

const pattern = (origin: string): string => `${origin}/*`;

/** Origines d'images à demander pour cet onglet : illisibles par la page, pas encore accordées ni déjà demandées. */
export async function imageOriginsToRequest(tabId: number): Promise<string[]> {
  try {
    const [injected] = await chrome.scripting.executeScript({ target: { tabId }, func: unreadableImageOrigins });
    const origins = injected?.result ?? [];
    if (origins.length === 0) return [];
    const raw = (await chrome.storage.session.get(ASKED_KEY)) as { [ASKED_KEY]?: unknown };
    const asked = Array.isArray(raw[ASKED_KEY]) ? (raw[ASKED_KEY] as unknown[]) : [];
    const granted = await Promise.all(origins.map((o) => chrome.permissions.contains({ origins: [pattern(o)] })));
    return origins.filter((o, i) => !granted[i] && !asked.includes(o));
  } catch {
    return []; // page protégée du navigateur, onglet fermé…
  }
}

/** Pose la question du navigateur (à appeler dans le clic de l'utilisateur). Ne rejette jamais. */
export async function requestImageAccess(origins: readonly string[], tabId: number): Promise<boolean> {
  if (origins.length === 0) return true;
  const pending: PendingBatch = { tabId, at: Date.now() };
  // Sans attendre : la question doit partir pendant le clic, et la popup peut se fermer dès qu'elle s'affiche.
  void (async () => {
    const raw = (await chrome.storage.session.get(ASKED_KEY)) as { [ASKED_KEY]?: unknown };
    const asked = Array.isArray(raw[ASKED_KEY]) ? (raw[ASKED_KEY] as unknown[]) : [];
    await chrome.storage.session.set({ [PENDING_BATCH_KEY]: pending, [ASKED_KEY]: [...new Set([...asked, ...origins])] });
  })().catch(() => undefined);
  try {
    return await chrome.permissions.request({ origins: origins.map(pattern) });
  } catch {
    return false;
  }
}

/** Traduction restée en attente de la réponse du navigateur (une seule fois, et seulement si elle vient d'être demandée). */
export async function takePendingBatch(now = Date.now()): Promise<number | undefined> {
  const raw = (await chrome.storage.session.get(PENDING_BATCH_KEY)) as { [PENDING_BATCH_KEY]?: Partial<PendingBatch> };
  const pending = raw[PENDING_BATCH_KEY];
  if (!pending) return undefined;
  await chrome.storage.session.remove(PENDING_BATCH_KEY);
  const fresh = typeof pending.at === 'number' && now - pending.at < PENDING_BATCH_TTL_MS;
  return fresh && typeof pending.tabId === 'number' ? pending.tabId : undefined;
}
