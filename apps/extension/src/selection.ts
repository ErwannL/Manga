import { frTranslator } from '@manga/client-core';
import type { AppTranslator } from '@manga/client-core';

export const SELECTION_HOST_ATTR = 'data-manga-selection';
const MIN_SIDE_PX = 48;

const STYLE = `
:host { all: initial; }
.outline { position: fixed; box-sizing: border-box; border: 3px solid #ffd400; outline: 2px solid #111111; pointer-events: none; display: none; }
.banner {
  position: fixed; left: 50%; top: 8px; transform: translateX(-50%); max-width: 90vw;
  font: 600 14px/1.3 system-ui, sans-serif; color: #ffffff; background: #1a1a1a;
  border: 2px solid #ffffff; border-radius: 8px; padding: 8px 12px; pointer-events: none;
}
`;

/** Images candidates : visibles, assez grandes, au moins en partie dans la fenêtre. */
export function listCandidates(doc: Document = document): HTMLImageElement[] {
  return Array.from(doc.images).filter((img) => {
    const r = img.getBoundingClientRect();
    if (r.width < MIN_SIDE_PX || r.height < MIN_SIDE_PX) return false;
    if (r.bottom <= 0 || r.right <= 0 || r.top >= window.innerHeight || r.left >= window.innerWidth) return false;
    const cs = getComputedStyle(img);
    return cs.visibility !== 'hidden' && cs.display !== 'none';
  });
}

/** Côté minimal (px affichés et px naturels) pour « Traduire toute la page » : icônes, avatars et pixels de suivi sont ignorés. */
export const MIN_BATCH_SIDE_PX = 150;

/**
 * Images à traduire pour « toute la page » : même logique de visibilité que la sélection, mais sur tout le document
 * (pas seulement la fenêtre), sans les petites images ni les doublons d'URL.
 */
export function listEligibleImages(doc: Document = document): HTMLImageElement[] {
  const seen = new Set<string>();
  return Array.from(doc.images).filter((img) => {
    const r = img.getBoundingClientRect();
    if (r.width < MIN_BATCH_SIDE_PX || r.height < MIN_BATCH_SIDE_PX) return false;
    if (img.complete && (img.naturalWidth < MIN_BATCH_SIDE_PX || img.naturalHeight < MIN_BATCH_SIDE_PX)) return false;
    const cs = getComputedStyle(img);
    if (cs.visibility === 'hidden' || cs.display === 'none') return false;
    const src = img.currentSrc || img.src;
    if (!src || seen.has(src)) return false;
    seen.add(src);
    return true;
  });
}

/**
 * Mode sélection : survol (souris) ou clavier (flèches / Tab, Entrée pour valider, Échap pour annuler).
 * Renvoie une fonction d'arrêt idempotente.
 */
export function startSelection(onPick: (img: HTMLImageElement) => void, onCancel?: () => void, tr: AppTranslator = frTranslator): () => void {
  const host = document.createElement('div');
  host.setAttribute(SELECTION_HOST_ATTR, '');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  const outline = document.createElement('div');
  outline.className = 'outline';
  const banner = document.createElement('div');
  banner.className = 'banner';
  banner.setAttribute('role', 'status');
  banner.setAttribute('aria-live', 'polite');
  banner.textContent = tr.t('selection.banner');
  root.append(style, outline, banner);
  document.documentElement.append(host);

  let current: HTMLImageElement | undefined;
  let stopped = false;

  const draw = (): void => {
    if (!current || !current.isConnected) {
      outline.style.display = 'none';
      return;
    }
    const r = current.getBoundingClientRect();
    outline.style.cssText = `display:block;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;`;
  };

  const setCurrent = (img: HTMLImageElement | undefined): void => {
    if (img === current) return;
    current = img;
    draw();
    if (img) banner.textContent = tr.t('selection.selected', { width: img.naturalWidth, height: img.naturalHeight });
  };

  const imageAt = (x: number, y: number): HTMLImageElement | undefined => {
    const candidates = new Set(listCandidates());
    return document.elementsFromPoint(x, y).find((el): el is HTMLImageElement => el instanceof HTMLImageElement && candidates.has(el));
  };

  const move = (step: 1 | -1): void => {
    const list = listCandidates();
    if (list.length === 0) return;
    const i = current ? list.indexOf(current) : -1;
    const next = list[(i + step + list.length) % list.length];
    if (!next) return;
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    setCurrent(next);
    draw();
  };

  const onMouseMove = (e: MouseEvent): void => setCurrent(imageAt(e.clientX, e.clientY) ?? current);
  const onClick = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    const img = imageAt(e.clientX, e.clientY) ?? current;
    if (img) {
      stop();
      onPick(img);
    }
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    switch (e.key) {
      case 'Escape':
        e.preventDefault();
        e.stopPropagation();
        stop();
        onCancel?.();
        return;
      case 'ArrowRight':
      case 'ArrowDown':
        e.preventDefault();
        move(1);
        return;
      case 'ArrowLeft':
      case 'ArrowUp':
        e.preventDefault();
        move(-1);
        return;
      case 'Tab':
        e.preventDefault();
        move(e.shiftKey ? -1 : 1);
        return;
      case 'Enter':
      case ' ':
        e.preventDefault();
        e.stopPropagation();
        if (current) {
          const picked = current;
          stop();
          onPick(picked);
        }
        return;
      default:
    }
  };

  const opts = { capture: true } as const;
  document.addEventListener('mousemove', onMouseMove, opts);
  document.addEventListener('click', onClick, opts);
  document.addEventListener('keydown', onKeyDown, opts);
  window.addEventListener('scroll', draw, { capture: true, passive: true });
  window.addEventListener('resize', draw, { passive: true });

  function stop(): void {
    if (stopped) return;
    stopped = true;
    document.removeEventListener('mousemove', onMouseMove, opts);
    document.removeEventListener('click', onClick, opts);
    document.removeEventListener('keydown', onKeyDown, opts);
    window.removeEventListener('scroll', draw, { capture: true });
    window.removeEventListener('resize', draw);
    host.remove();
  }
  return stop;
}
