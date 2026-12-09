import { PRODUCT_NAME } from '@manga/shared';

export interface NavItem {
  href: string;
  label: string;
}

export const MAIN_NAV: NavItem[] = [
  { href: '/', label: 'Accueil' },
  { href: '/fonctionnalites/', label: 'Fonctionnalités' },
  { href: '/tarifs/', label: 'Tarifs' },
  { href: '/telechargement/', label: 'Télécharger' },
  { href: '/compte/', label: 'Compte' },
];

export const LEGAL_NAV: NavItem[] = [
  { href: '/mentions-legales/', label: 'Mentions légales' },
  { href: '/confidentialite/', label: 'Politique de confidentialité' },
  { href: '/cgu/', label: 'CGU' },
  { href: '/cgv/', label: 'CGV' },
];

export const SITE_NAME = PRODUCT_NAME;

/** Compare sans tenir compte du slash final. */
export function isCurrent(href: string, path: string): boolean {
  const norm = (p: string) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
  return norm(href) === norm(path);
}
