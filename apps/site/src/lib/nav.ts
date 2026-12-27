import { PRODUCT_NAME } from '@manga/shared';
import { withBase } from './base';
import { ROUTES, siteTranslator } from '../i18n';
import type { Lang, RouteKey, SiteKey } from '../i18n';

export interface NavItem {
  href: string;
  label: string;
}

const MAIN_ROUTES: ReadonlyArray<readonly [RouteKey, SiteKey]> = [
  ['home', 'nav.home'],
  ['features', 'nav.features'],
  ['pricing', 'nav.pricing'],
  ['download', 'nav.download'],
  ['account', 'nav.account'],
];

/** Navigation principale dans la langue de la page. */
export function mainNav(lang: Lang): NavItem[] {
  const t = siteTranslator(lang);
  return MAIN_ROUTES.map(([route, key]) => ({ href: ROUTES[route][lang], label: t.t(key) }));
}

export const MAIN_NAV: NavItem[] = mainNav('fr');

/** Pages légales : françaises uniquement (les pages anglaises y renvoient avec une mention). */
export const LEGAL_NAV: NavItem[] = [
  { href: withBase('/mentions-legales/'), label: 'Mentions légales' },
  { href: withBase('/confidentialite/'), label: 'Politique de confidentialité' },
  { href: withBase('/cgu/'), label: 'CGU' },
  { href: withBase('/cgv/'), label: 'CGV' },
];

export const SITE_NAME = PRODUCT_NAME;

/** Compare sans tenir compte du slash final. */
export function isCurrent(href: string, path: string): boolean {
  const norm = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
  return norm(href) === norm(path);
}
