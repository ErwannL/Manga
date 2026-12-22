// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appTranslator } from '@manga/client-core';

vi.mock('../src/fonts.js', () => ({ ensureFonts: () => Promise.resolve() }));
const { VEIL_HOST_ATTR, createVeil } = await import('../src/veil.js');

const tr = appTranslator('fr');
const root = (): ShadowRoot | undefined => document.querySelector(`[${VEIL_HOST_ATTR}]`)?.shadowRoot ?? undefined;
const text = (selector: string): string | null | undefined => root()?.querySelector(selector)?.textContent;
const status = { ratio: 0.4, detail: 'Images prêtes : 4 sur 10', note: '', urgent: false };

describe('bandeau de lecture', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.querySelectorAll(`[${VEIL_HOST_ATTR}]`).forEach((n) => n.remove());
  });

  it('avance sans jamais reculer', () => {
    const veil = createVeil(tr, () => undefined);
    veil.update(status);
    veil.update({ ...status, ratio: 0.2 });
    expect(text('.percent')).toBe('40 %');
    expect(root()?.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('40');
    expect(text('.detail')).toBe('Images prêtes : 4 sur 10');
    void veil.lift();
  });

  it('garde le clavier pour lui, sauf les raccourcis du navigateur, et Échap lit sans attendre', async () => {
    const seen = vi.fn();
    const skip = vi.fn();
    document.addEventListener('keydown', seen);
    const veil = createVeil(tr, skip);
    const press = (init: KeyboardEventInit): KeyboardEvent => {
      const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
      document.body.dispatchEvent(e);
      return e;
    };
    expect(press({ key: 'ArrowRight' }).defaultPrevented).toBe(true);
    expect(seen).not.toHaveBeenCalled();
    expect(press({ key: 'r', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(seen).toHaveBeenCalledTimes(1);
    press({ key: 'Escape' });
    expect(skip).toHaveBeenCalledTimes(1);
    // Une fois levé, la page retrouve son clavier.
    const lifted = veil.lift();
    press({ key: 'ArrowRight' });
    expect(seen).toHaveBeenCalledTimes(2);
    await vi.runAllTimersAsync();
    await lifted;
    expect(root()).toBeUndefined();
    document.removeEventListener('keydown', seen);
  });

  it('finit par « Bonne lecture ! » à 100 %, puis disparaît', async () => {
    const veil = createVeil(tr, () => undefined);
    veil.update(status);
    const finished = veil.finish('');
    await vi.advanceTimersByTimeAsync(500);
    expect(text('.title')).toBe('Bonne lecture !');
    expect(text('.percent')).toBe('100 %');
    await vi.runAllTimersAsync();
    await finished;
    expect(root()).toBeUndefined();
  });

  it('arrêt expliqué : attend que le lecteur ferme', async () => {
    const veil = createVeil(tr, () => undefined);
    let closed = false;
    void veil.halt('Traduction impossible', 'Ajoutez votre clé', 'Fermer').then(() => (closed = true));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(closed).toBe(false);
    expect(text('.note')).toBe('Ajoutez votre clé');
    root()?.querySelector('button')?.click();
    await vi.runAllTimersAsync();
    expect(closed).toBe(true);
    expect(root()).toBeUndefined();
  });
});
