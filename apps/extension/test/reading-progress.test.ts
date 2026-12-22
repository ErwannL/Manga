import { describe, expect, it } from 'vitest';
import { RELEASE_MS, RELEASE_TAIL_MS, SCOUT_SHARE, SLOW_MS, minutesLeft, patience, readingRatio, translatedRatio } from '../src/reading-progress.js';

describe('bandeau de lecture : avancement', () => {
  it('va de 0 à 1, les images en cours comptent pour leur part traduite', () => {
    expect(readingRatio({ scouted: 0, total: 0, done: 0, partial: 0 })).toBe(0);
    expect(readingRatio({ scouted: 1, total: 0, done: 0, partial: 0 })).toBeCloseTo(SCOUT_SHARE);
    expect(readingRatio({ scouted: 1, total: 10, done: 10, partial: 0 })).toBe(1);
    expect(translatedRatio({ scouted: 1, total: 10, done: 4, partial: 1.5 })).toBeCloseTo(0.55);
  });

  it('pendant le parcours, 2 images finies sur 2 connues ne veulent pas dire presque terminé', () => {
    expect(readingRatio({ scouted: 0.1, total: 2, done: 2, partial: 0 })).toBeLessThan(0.15);
  });

  it('estime le temps restant seulement quand la vitesse est connue', () => {
    expect(minutesLeft(3000, 0.5)).toBeUndefined();
    expect(minutesLeft(60_000, 0.01)).toBeUndefined();
    expect(minutesLeft(60_000, 0.25)).toBe(3);
    expect(minutesLeft(60_000, 0.9)).toBe(0); // quelques secondes
  });
});

describe('bandeau de lecture : patience', () => {
  it('prévient, puis libère le lecteur quand plus rien n’avance', () => {
    expect(patience(SLOW_MS - 1, 0.3)).toBe('ok');
    expect(patience(SLOW_MS, 0.3)).toBe('slow');
    expect(patience(RELEASE_MS, 0.3)).toBe('release');
  });

  it('n’attend pas aussi longtemps une dernière image qui traîne', () => {
    expect(patience(RELEASE_TAIL_MS, 0.95)).toBe('release');
    expect(patience(RELEASE_TAIL_MS, 0.5)).toBe('slow');
  });
});
