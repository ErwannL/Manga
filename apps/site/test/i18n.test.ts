import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES, CREDIT_PACKS, PLANS } from '@manga/shared';
import { LANGS, aroundSlot, en, fr, langOfPath, richParts, routeFor, siteTranslator, splitSlots } from '../src/i18n';
import { buildBillingView } from '../src/lib/billing';
import { buildKeyRows, revokeConfirmMessage } from '../src/lib/api-keys';
import { buildPackViews, buildPlanViews } from '../src/lib/pricing';
import { mainNav } from '../src/lib/nav';

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? '').sort();

describe('i18n du site : dictionnaires fr / en', () => {
  it('ont exactement les mêmes clés', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
  });

  it('n’ont aucune valeur vide', () => {
    for (const [name, dict] of Object.entries({ fr, en })) {
      for (const [key, value] of Object.entries(dict)) expect(value.trim(), `${name}:${key}`).not.toBe('');
    }
  });

  it('gardent les mêmes paramètres {…} et marqueurs [[…]]', () => {
    for (const key of Object.keys(fr) as Array<keyof typeof fr>) {
      expect(placeholders(en[key]), key).toEqual(placeholders(fr[key]));
      expect(en[key].includes('[['), key).toBe(fr[key].includes('[['));
    }
  });

  it('n’ont aucune URL, aucun balisage HTML ni accolade orpheline', () => {
    for (const [name, dict] of Object.entries({ fr, en })) {
      for (const [key, value] of Object.entries(dict)) {
        expect(value, `${name}:${key}`).not.toMatch(/https?:\/\/|<\/?[a-z]/i);
        expect(value.replace(/\{\w+\}/g, ''), `${name}:${key}`).not.toMatch(/[{}]/);
      }
    }
  });

  it('l’anglais n’est pas du français recopié (hors termes volontairement identiques)', () => {
    const identical = Object.keys(fr).filter((k) => fr[k as keyof typeof fr] === en[k as keyof typeof en]);
    // Identiques par nature : ligne anglaise illustrée, mot « Original », chiffres, textes sans mot traduisible.
    const allowed = new Set([
      'home.trio.original',
      'home.trio.en',
      'home.ghost.nums',
      'pages.count_one',
      'pages.count_other',
      'home.atout2.title',
      'pricing.pagesUnit',
      'account.keys.colAction',
      // Menus de la console Anthropic, qui n'existe qu'en anglais : libellés repris tels quels.
      'download.key.k2.link',
      'download.key.k3.link',
    ]);
    expect(identical.filter((k) => !allowed.has(k) && !/^(en\.)?\{\w+\}$/.test(fr[k as keyof typeof fr]))).toEqual([]);
  });

  it('gardent les mentions d’honnêteté : prix à venir, langues bêta, essai limité, documents juridiques en français', () => {
    expect(en['pricing.placeholder']).toMatch(/to come/i);
    expect(fr['pricing.placeholder']).toMatch(/à venir/i);
    expect(en['home.hero.fine']).toMatch(/pricing to come/i);
    expect(en['home.hero.fine']).toContain('{count}');
    expect(en['home.atout3.body']).toMatch(/beta/i);
    expect(en['home.lang.body']).toMatch(/beta/i);
    expect(en['home.ghost.strong']).toMatch(/no more/i);
    expect(en['home.trio.note']).toMatch(/hand-written illustration, not tool output/i);
    expect(en['pricing.noLifetime.strong']).toMatch(/no lifetime purchase/i);
    expect(en['footer.legalNote']).toBe('Legal documents are available in French');
    expect(en['home.mem.lead']).toMatch(/excerpts below are in French/i);
  });

  it('en anglais aussi : aucun vocabulaire de plateforme de lecture, ni franchise, ni réseau social', () => {
    const banned = [
      /read(ing)?\s+(your\s+|the\s+|some\s+|free\s+|online\s+)?(scans?|manga|chapters?)\b/i,
      /latest\s+chapters/i,
      /new\s+chapters/i,
      /chapters?\s+(added|updated|released)/i,
      /scans?\s+to\s+read/i,
      /manga\s+(library|catalog(ue)?|reader)/i,
      /\b(naruto|one piece|dragon ball|ghibli|totoro|sailor moon|pok[eé]mon|bleach|attack on titan|my hero|demon slayer|jujutsu|kimetsu|luffy|goku|crunchyroll|funimation|mantra|inkr|yomi)\b/i,
      /(discord|twitter|tiktok|youtube|instagram|facebook)/i,
    ];
    for (const [key, value] of Object.entries(en)) for (const re of banned) expect(value, `${key}: ${re}`).not.toMatch(re);
  });

  it('routes : chaque page publique existe dans les deux langues, /en/ pour l’anglais', () => {
    for (const key of ['home', 'features', 'pricing', 'download', 'account'] as const) {
      expect(routeFor(key, 'fr')).not.toMatch(/^\/en/);
      expect(routeFor(key, 'en')).toMatch(/^\/en\//);
    }
    expect(routeFor('pricing', 'fr')).toBe('/tarifs/');
    expect(routeFor('pricing', 'en')).toBe('/en/pricing/');
    expect(LANGS).toEqual(['fr', 'en']);
    expect(langOfPath('/en/pricing/')).toBe('en');
    expect(langOfPath('/en')).toBe('en');
    expect(langOfPath('/tarifs/')).toBe('fr');
    expect(langOfPath('/encore/')).toBe('fr');
  });

  it('navigation principale : mêmes entrées, adresses de la langue', () => {
    expect(mainNav('fr').map((i) => i.href)).toEqual(['/', '/fonctionnalites/', '/tarifs/', '/telechargement/', '/compte/']);
    expect(mainNav('en').map((i) => i.href)).toEqual(['/en/', '/en/features/', '/en/pricing/', '/en/download/', '/en/account/']);
    expect(mainNav('en').map((i) => i.label)).toEqual(['Home', 'Features', 'Pricing', 'Download', 'Account']);
  });

  it('outils de balisage', () => {
    expect(richParts('a [[b]] c')).toEqual([
      { text: 'a ', em: false },
      { text: 'b', em: true },
      { text: ' c', em: false },
    ]);
    expect(aroundSlot('avant {link} après')).toEqual(['avant ', ' après']);
    expect(splitSlots('a {x} b {y} c', ['x', 'y'])).toEqual(['a ', ' b ', ' c']);
    expect(siteTranslator('en').t('nav.home')).toBe('Home');
    expect(siteTranslator('fr').t('nav.home')).toBe('Accueil');
  });

  it('tarifs en anglais : jamais de prix inventé, nombres et pluriels à l’anglaise', () => {
    const plans = buildPlanViews(PLANS, 'en');
    const packs = buildPackViews(CREDIT_PACKS, 'en');
    const text = JSON.stringify([plans, packs]);
    expect(text).toMatch(/Price to come/);
    expect(text).not.toMatch(/[€$£]|\d\s?(eur|euros)\b/i);
    expect(plans).toHaveLength(Object.keys(PLANS).length);
    expect(plans.map((p) => p.label)).toEqual(['Free', 'Monthly', 'Annual']);
    expect(plans[0]?.quota).toBe('10 pages per month');
    expect(packs.find((p) => p.pages === 1000)?.label).toBe('1,000-page pack');
    expect(packs.find((p) => p.pages === 1000)?.quota).toBe('1,000 pages extra, with no monthly expiry');
  });

  it('paiement et clés d’API : messages dans la langue demandée', () => {
    expect(buildBillingView(null, undefined, 'en').message).toBe('Payment is not open yet. Check back soon: pricing is to come.');
    expect(buildBillingView(null).message).toBe(fr['account.billing.unavailable']);
    expect(revokeConfirmMessage('Studio', 'en')).toContain('“Studio”');
    const key = { id: 'k', name: 'Studio', prefix: 'mk_x', createdAt: '2026-12-09T10:00:00.000Z', lastUsedAt: null, revokedAt: null };
    expect(buildKeyRows([key], 'en')[0]).toMatchObject({ lastUsedAt: 'Never used', revokeLabel: 'Revoke the key Studio' });
    expect(buildKeyRows([key])[0]).toMatchObject({ lastUsedAt: 'Jamais utilisée', revokeLabel: 'Révoquer la clé Studio' });
  });
});

describe('messages des codes d’erreur de l’API (site)', () => {
  it('chaque code partagé a un message fr et en non vide', () => {
    for (const code of API_ERROR_CODES) {
      const key = `account.apiErr.${code}` as keyof typeof fr;
      expect(fr[key]?.trim(), `fr:${code}`).toBeTruthy();
      expect(en[key]?.trim(), `en:${code}`).toBeTruthy();
    }
  });
});
