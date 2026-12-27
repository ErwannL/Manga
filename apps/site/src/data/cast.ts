/*
  Manifeste du « casting » : les personnages détourés (WebP transparent) que le site peut afficher.
  Tant qu'une entrée manque, le composant CastMember n'affiche RIEN (aucun cadre vide).
  Pour activer un personnage : déposer public/img/cast/<nom>-540.webp et <nom>-1080.webp, puis déclarer ici ses dimensions (version « 1080 »).
  Les poses (illustrations IA fournies par le porteur du projet) sont en HD : 1080 px de haut détourées (PNG RGBA) ; la version « 1080 » est
  la pose à sa taille, la « 540 » en fait la moitié. Ce sont donc de vrais 1x / 2x et les descripteurs srcset sont les largeurs réelles.
  `panel` est une image de fond optionnelle pour les cases de la démo (public/img/cast/panel-*.webp).
*/
import { withBase } from '../lib/base';

export type CastName = 'mascot' | 'cheer' | 'lead' | 'heroine' | 'guide' | 'presenter';
export type CastKey = CastName | 'panel';

export interface CastImage {
  /** Dimensions de la version « 1080 » (le ratio sert à réserver la place, sans saut de mise en page). */
  width: number;
  height: number;
  /** Largeur réelle de la version « 540 » (par défaut la moitié de `width`, arrondie). */
  smallWidth?: number;
}

export type CastManifest = Partial<Record<CastKey, CastImage>>;

/** Images actuellement disponibles (une seule héroïne, six poses HD). */
export const CAST_MANIFEST: CastManifest = {
  lead: { width: 538, height: 1080, smallWidth: 270 }, // téléphone en main : héros, à droite
  mascot: { width: 570, height: 1080, smallWidth: 286 }, // elle montre du doigt : près des boutons
  cheer: { width: 498, height: 1080, smallWidth: 248 }, // clin d'œil, pouce levé : grand final
  guide: { width: 494, height: 1080, smallWidth: 248 }, // elle lit : section des atouts
  heroine: { width: 544, height: 1080, smallWidth: 272 }, // elle salue : section des langues
  presenter: { width: 522, height: 1080, smallWidth: 262 }, // trois quarts, mains jointes : en-têtes de pages
};

export interface CastSources {
  src: string;
  srcset: string;
  width: number;
  height: number;
}

/** Sources d'un personnage, ou `null` si l'image n'existe pas (le composant ne rend alors rien). */
export function castSources(name: CastKey, manifest: CastManifest = CAST_MANIFEST): CastSources | null {
  const entry = manifest[name];
  if (!entry || entry.width <= 0 || entry.height <= 0) return null;
  const base = withBase(`/img/cast/${name}`);
  const small = entry.smallWidth ?? Math.round(entry.width / 2);
  return { src: `${base}-1080.webp`, srcset: `${base}-540.webp ${small}w, ${base}-1080.webp ${entry.width}w`, width: entry.width, height: entry.height };
}

export const hasCast = (name: CastKey, manifest: CastManifest = CAST_MANIFEST): boolean => castSources(name, manifest) !== null;
