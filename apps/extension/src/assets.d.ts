/** Fichiers binaires embarqués par esbuild (`loader: { '.woff2': 'binary' }`) : octets du fichier. */
declare module '*.woff2' {
  const data: Uint8Array<ArrayBuffer>;
  export default data;
}
