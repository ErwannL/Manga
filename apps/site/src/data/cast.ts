/*
  Manifeste du « casting » : les personnages détourés (WebP transparent) que le site peut afficher.
  Les images arrivent plus tard : tant qu'une entrée manque, le composant CastMember n'affiche RIEN (aucun cadre vide).
  Pour activer un personnage : déposer public/img/cast/<nom>-480.webp et <nom>-960.webp, puis déclarer ici ses dimensions (largeur 960).
  `panel` est une image de fond optionnelle pour les cases de la démo (public/img/cast/panel-*.webp).
*/
export type CastName = 'mascot' | 'lead' | 'heroine' | 'guide';
export type CastKey = CastName | 'panel';

export interface CastImage {
  /** Dimensions de la version 960 px (le ratio sert à réserver la place, sans saut de mise en page). */
  width: number;
  height: number;
}

export type CastManifest = Partial<Record<CastKey, CastImage>>;

/** Images actuellement disponibles. Vide tant que les illustrations ne sont pas livrées. */
export const CAST_MANIFEST: CastManifest = {};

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
  const base = `/img/cast/${name}`;
  return { src: `${base}-960.webp`, srcset: `${base}-480.webp 480w, ${base}-960.webp 960w`, width: entry.width, height: entry.height };
}

export const hasCast = (name: CastKey, manifest: CastManifest = CAST_MANIFEST): boolean => castSources(name, manifest) !== null;
