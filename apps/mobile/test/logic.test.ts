import { describe, expect, it } from 'vitest';
import { ApiError } from '@manga/client-core';
import { MAX_PICKED_BYTES, RIGHTS_NOTICE, checkPickedFile, describeError, fitsApiLimit, languageLabel, quotaSummary } from '../src/logic.js';
import { resolveApiUrl } from '../src/config.js';
import { clearSession, loadSession, saveSession } from '../src/session.js';

const quota = (over: Partial<Parameters<typeof quotaSummary>[0]> = {}): Parameters<typeof quotaSummary>[0] => ({
  plan: 'free',
  pagesPerPeriod: 10,
  pagesUsed: 9,
  pagesRemaining: 1,
  credits: 0,
  periodStart: '2026-12-01T00:00:00.000Z',
  periodEnd: '2027-01-01T00:00:00.000Z',
  ...over,
});

describe('checkPickedFile', () => {
  it('accepte PNG, JPEG, WebP tels quels', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp']) {
      expect(checkPickedFile({ type, size: 1000 })).toEqual({ ok: true, needsConversion: false });
    }
  });
  it('demande une conversion pour HEIC', () => {
    expect(checkPickedFile({ type: 'image/heic', size: 1000 })).toEqual({ ok: true, needsConversion: true });
  });
  it('refuse non-image, fichier vide et fichier trop gros', () => {
    expect(checkPickedFile({ type: 'application/pdf', size: 10 }).ok).toBe(false);
    expect(checkPickedFile({ type: 'image/png', size: 0 }).ok).toBe(false);
    expect(checkPickedFile({ type: 'image/png', size: MAX_PICKED_BYTES + 1 }).ok).toBe(false);
  });
});

describe('logique d’affichage', () => {
  it('limite de l’API : 8 Mo décodés', () => {
    expect(fitsApiLimit('A'.repeat(100))).toBe(true);
    expect(fitsApiLimit('A'.repeat(12 * 1024 * 1024))).toBe(false);
  });
  it('messages d’erreur', () => {
    expect(describeError(new ApiError(401, 'UNAUTHORIZED', 'x'))).toMatchObject({ unauthorized: true });
    expect(describeError(new ApiError(0, 'NETWORK', 'x')).message).toMatch(/joindre l'API/);
    expect(describeError(new ApiError(429, 'QUOTA_EXCEEDED', 'Quota épuisé'))).toEqual({ message: expect.stringMatching(/^Quota de pages épuisé/) as string, unauthorized: false });
    expect(describeError(new ApiError(418, 'NOUVEAU_CODE', 'Message serveur'))).toEqual({ message: 'Message serveur', unauthorized: false });
    expect(describeError(new Error('boom')).unauthorized).toBe(false);
  });
  it('langue et quota', () => {
    expect(languageLabel('fr')).toBe('Français');
    expect(languageLabel('xx')).toBe('xx');
    expect(quotaSummary(quota())).toBe('1 page restante');
    expect(quotaSummary(quota({ pagesRemaining: 0, credits: 5 }))).toBe('0 page restante + 5 crédits');
  });
  it('la mention de droits est présente', () => {
    expect(RIGHTS_NOTICE).toBe('uniquement des images que vous avez le droit de traiter');
  });
});

describe('resolveApiUrl', () => {
  it('normalise et impose https hors localhost', () => {
    expect(resolveApiUrl('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(resolveApiUrl('https://api.example.test')).toBe('https://api.example.test');
    expect(() => resolveApiUrl('http://api.example.test')).toThrow();
    expect(() => resolveApiUrl('nimporte quoi')).toThrow();
  });
});

describe('session', () => {
  const store = (): Storage => {
    const m = new Map<string, string>();
    return {
      getItem: (k) => m.get(k) ?? null,
      setItem: (k, v) => void m.set(k, v),
      removeItem: (k) => void m.delete(k),
    } as Storage;
  };
  it('enregistre, relit et efface', () => {
    const s = store();
    expect(loadSession(s)).toBeUndefined();
    saveSession(s, { token: 't', email: 'a@b.c' });
    expect(loadSession(s)).toEqual({ token: 't', email: 'a@b.c' });
    clearSession(s);
    expect(loadSession(s)).toBeUndefined();
  });
  it('ignore un contenu corrompu', () => {
    const s = store();
    s.setItem('manga.mobile.session', '{oops');
    expect(loadSession(s)).toBeUndefined();
    s.setItem('manga.mobile.session', JSON.stringify({ token: '', email: 'x' }));
    expect(loadSession(s)).toBeUndefined();
  });
});
