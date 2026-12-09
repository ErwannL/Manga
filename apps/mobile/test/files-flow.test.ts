import { describe, expect, it } from 'vitest';
import { ApiError } from '@manga/client-core';
import { classifyFailure, isReadingDirection, loadReadingDirection, readingModeForDirection, saveReadingDirection, translateSequentially } from '../src/files/translate-flow.js';

describe('classement des échecs', () => {
  it('quota, session, panne passagère, page défectueuse', () => {
    expect(classifyFailure(new ApiError(402, 'QUOTA_EXCEEDED', 'x'))).toBe('quota');
    expect(classifyFailure(new ApiError(429, 'QUOTA_EXCEEDED', 'x'))).toBe('quota');
    expect(classifyFailure(new ApiError(401, 'UNAUTHENTICATED', 'x'))).toBe('unauthorized');
    expect(classifyFailure(new ApiError(0, 'NETWORK', 'x'))).toBe('transient');
    expect(classifyFailure(new ApiError(429, 'RATE_LIMITED', 'x'))).toBe('transient');
    expect(classifyFailure(new ApiError(503, 'INTERNAL', 'x'))).toBe('transient');
    expect(classifyFailure(new Error('image illisible'))).toBe('page');
  });
});

describe('Traduire tout', () => {
  const hooks = (stop: () => boolean = () => false): { starts: number[]; errors: number[]; h: Parameters<typeof translateSequentially>[2] } => {
    const starts: number[] = [];
    const errors: number[] = [];
    return { starts, errors, h: { stopRequested: stop, onStart: (i) => starts.push(i), onPageError: (i) => errors.push(i) } };
  };

  it('traduit dans l’ordre', async () => {
    const seen: number[] = [];
    const k = hooks();
    const r = await translateSequentially([0, 1, 2], (i) => Promise.resolve(void seen.push(i)), k.h);
    expect(seen).toEqual([0, 1, 2]);
    expect(r).toEqual({ done: 3 });
  });

  it('s’arrête sur quota épuisé, sans envoyer les pages suivantes', async () => {
    const seen: number[] = [];
    const k = hooks();
    const r = await translateSequentially(
      [0, 1, 2, 3],
      (i) => {
        seen.push(i);
        return i === 2 ? Promise.reject(new ApiError(402, 'QUOTA_EXCEEDED', 'quota')) : Promise.resolve();
      },
      k.h,
    );
    expect(seen).toEqual([0, 1, 2]);
    expect(r).toMatchObject({ done: 2, stoppedBy: 'quota' });
  });

  it('saute une page défectueuse puis continue', async () => {
    const k = hooks();
    const r = await translateSequentially([0, 1, 2], (i) => (i === 1 ? Promise.reject(new Error('x')) : Promise.resolve()), k.h);
    expect(r).toEqual({ done: 2 });
    expect(k.errors).toEqual([1]);
  });

  it('s’arrête sur demande de l’utilisateur', async () => {
    let stop = false;
    const k = hooks(() => stop);
    const r = await translateSequentially(
      [0, 1, 2],
      (i) => {
        if (i === 0) stop = true;
        return Promise.resolve();
      },
      k.h,
    );
    expect(r).toEqual({ done: 1, stoppedBy: 'user' });
    expect(k.starts).toEqual([0]);
  });

  it('s’arrête sur session expirée ou panne réseau', async () => {
    const k = hooks();
    expect((await translateSequentially([0, 1], () => Promise.reject(new ApiError(401, 'UNAUTHENTICATED', 'x')), k.h)).stoppedBy).toBe('unauthorized');
    expect((await translateSequentially([0, 1], () => Promise.reject(new ApiError(0, 'NETWORK', 'x')), k.h)).stoppedBy).toBe('transient');
  });
});

describe('sens de lecture', () => {
  it('correspondance avec le réglage du pipeline', () => {
    expect(readingModeForDirection('rtl')).toBe('manga');
    expect(readingModeForDirection('ltr')).toBe('comics');
    expect(readingModeForDirection('ttb')).toBe('webtoon');
  });

  it('mémorisation, valeur inconnue ignorée', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    expect(loadReadingDirection(storage)).toBeUndefined();
    saveReadingDirection(storage, 'ttb');
    expect(loadReadingDirection(storage)).toBe('ttb');
    store.set('manga.reading.direction', 'diagonal');
    expect(loadReadingDirection(storage)).toBeUndefined();
    expect(isReadingDirection('rtl')).toBe(true);
  });
});
