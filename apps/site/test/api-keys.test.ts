import { describe, expect, it } from 'vitest';
import { buildKeyRows, formatKeyDate, revokeConfirmMessage } from '../src/lib/api-keys';

describe('clés d’API : présentation', () => {
  it('formate les dates en français et gère l’absence de dernière utilisation', () => {
    expect(formatKeyDate('2026-12-01T10:00:00.000Z')).toBe('1 déc. 2026');
    expect(formatKeyDate(null)).toBe('Jamais utilisée');
    expect(formatKeyDate('pas une date', 'inconnue')).toBe('inconnue');
  });

  it('construit les lignes avec un libellé de révocation accessible', () => {
    const rows = buildKeyRows([
      { id: 'k1', name: 'Prod', prefix: 'mk_test_0123456789abcdef', createdAt: '2026-12-01T10:00:00.000Z', lastUsedAt: '2026-12-05T08:00:00.000Z', revokedAt: null },
    ]);
    expect(rows).toEqual([
      {
        id: 'k1',
        name: 'Prod',
        prefix: 'mk_test_0123456789abcdef',
        createdAt: '1 déc. 2026',
        lastUsedAt: '5 déc. 2026',
        revokeLabel: 'Révoquer la clé Prod',
      },
    ]);
  });

  it('le message de confirmation nomme la clé', () => {
    expect(revokeConfirmMessage('Prod')).toContain('« Prod »');
  });
});
