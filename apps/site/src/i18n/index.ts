import { createTranslator } from '@manga/shared';
import { withBase } from '../lib/base';
import type { Locale, Translator } from '@manga/shared';
import { en } from './en.js';
import { fr } from './fr.js';
import type { SiteKey } from './fr.js';

export type { SiteKey } from './fr.js';
export { en } from './en.js';
export { fr } from './fr.js';

/** Langue d'une page du site : le français (racine) ou l'anglais (`/en/`). */
export type Lang = Locale;
export const LANGS: readonly Lang[] = ['fr', 'en'];
export const DEFAULT_LANG: Lang = 'fr';

export type SiteTranslator = Translator<SiteKey>;

export const DICTIONARIES: Readonly<Record<Lang, Readonly<Record<SiteKey, string>>>> = { fr, en };

export const siteTranslator = (lang: Lang): SiteTranslator => createTranslator<SiteKey>(DICTIONARIES, lang);

/** Pages publiques traduites : une adresse par langue. Les pages légales n'existent qu'en français. */
const PAGES = {
  home: { fr: '/', en: '/en/' },
  features: { fr: '/fonctionnalites/', en: '/en/features/' },
  pricing: { fr: '/tarifs/', en: '/en/pricing/' },
  download: { fr: '/telechargement/', en: '/en/download/' },
  account: { fr: '/compte/', en: '/en/account/' },
} as const satisfies Record<string, Record<Lang, string>>;
export type RouteKey = keyof typeof PAGES;

export const ROUTES = Object.fromEntries(
  Object.entries(PAGES).map(([key, { fr, en }]) => [key, { fr: withBase(fr), en: withBase(en) }]),
) as Record<RouteKey, Record<Lang, string>>;

export const routeFor = (key: RouteKey, lang: Lang): string => ROUTES[key][lang];

/** Langue d'une adresse : `/en/…` est anglais, tout le reste français. */
export const langOfPath = (path: string): Lang => (path === '/en' || path.startsWith('/en/') ? 'en' : 'fr');

/** Découpe un texte `a [[b]] c` en segments ; `em` marque le passage à mettre en valeur. */
export function richParts(text: string): Array<{ text: string; em: boolean }> {
  return text
    .split(/\[\[|\]\]/)
    .map((part, i) => ({ text: part, em: i % 2 === 1 }))
    .filter((p) => p.text !== '');
}

/** Découpe un texte autour de l'emplacement `{name}` d'un lien : [avant, après]. */
export function aroundSlot(text: string, name = 'link'): [string, string] {
  const [before = '', ...rest] = text.split(`{${name}}`);
  return [before, rest.join(`{${name}}`)];
}

/** Découpe un texte autour de plusieurs emplacements `{a}`, `{b}`… pris dans cet ordre : n + 1 segments. */
export function splitSlots(text: string, names: readonly string[]): string[] {
  const out: string[] = [];
  let rest = text;
  for (const name of names) {
    const [before = '', after = ''] = aroundSlot(rest, name);
    out.push(before);
    rest = after;
  }
  out.push(rest);
  return out;
}

/** Formate un nombre selon la langue de la page (« 1 000 » / « 1,000 »). */
export const formatNumber = (n: number, lang: Lang): string => n.toLocaleString(lang === 'fr' ? 'fr-FR' : 'en-GB');
