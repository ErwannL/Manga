/// <reference types="astro/client" />

interface ImportMetaEnv {
  /** URL de base de l'API Manga (sans slash final), ex. https://api.exemple.org */
  readonly PUBLIC_API_URL?: string;
  /** URL de téléchargement du zip de l'extension (défaut : /downloads/manga-extension.zip). */
  readonly PUBLIC_EXTENSION_ZIP_URL?: string;
  readonly PUBLIC_CHROME_STORE_URL?: string;
  readonly PUBLIC_EDGE_STORE_URL?: string;
  /** Site du studio Kalyos (lien « Un projet du studio Kalyos » en pied de page ; absent = pas de lien). */
  readonly PUBLIC_STUDIO_URL?: string;
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
