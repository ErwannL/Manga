// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { applyI18n, appTranslator, fr } from '@manga/client-core';

// Vitest tourne depuis apps/extension (import.meta.url n'est pas un fichier sous jsdom).
const repoRoot = resolve(process.cwd(), '../..');
const read = (rel: string): string => readFileSync(join(repoRoot, rel), 'utf8');

/** Pages HTML statiques de l'extension et de la PWA : aucun texte en dur, tout passe par `data-i18n` / `data-i18n-attr`. */
const HTML_PAGES = ['apps/extension/src/popup/popup.html', 'apps/extension/src/editor/editor.html', 'apps/mobile/index.html'];
const TEXT_ATTRS = ['aria-label', 'title', 'placeholder', 'alt'];

describe('pages HTML : interface par clés i18n', () => {
  it.each(HTML_PAGES)('%s : chaque clé data-i18n existe dans le dictionnaire', (page) => {
    const doc = new DOMParser().parseFromString(read(page), 'text/html');
    const keys = [...doc.querySelectorAll('[data-i18n]')].map((e) => e.getAttribute('data-i18n') ?? '');
    for (const pair of [...doc.querySelectorAll('[data-i18n-attr]')].flatMap((e) => (e.getAttribute('data-i18n-attr') ?? '').split(';'))) {
      keys.push(pair.split(':')[1]?.trim() ?? '');
    }
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) expect(Object.keys(fr), `clé inconnue : ${key}`).toContain(key);
  });

  it.each(HTML_PAGES)('%s : aucun texte visible ni attribut textuel en dur', (page) => {
    const doc = new DOMParser().parseFromString(read(page), 'text/html');
    const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    const texts: string[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if ((n.parentElement?.tagName ?? '') === 'SCRIPT') continue;
      const text = n.textContent?.trim() ?? '';
      // « ? » : symbole du bouton d'aide (aria-hidden) ; « __PRODUCT_NAME__ » : nom commercial, jamais traduit.
      if (text !== '' && text !== '?' && text !== '__PRODUCT_NAME__') texts.push(text);
    }
    expect(texts).toEqual([]);
    for (const attr of TEXT_ATTRS) {
      const hard = [...doc.querySelectorAll(`[${attr}]`)].filter((e) => !(e.getAttribute('data-i18n-attr') ?? '').includes(`${attr}:`));
      expect(hard.map((e) => e.outerHTML), `attribut ${attr} en dur`).toEqual([]);
    }
  });

  it('applyI18n : textes, attributs, <html lang> et nom du produit, en français puis en anglais', () => {
    document.documentElement.lang = '';
    document.body.innerHTML = '<h1 data-i18n="ed.heading"></h1><button data-i18n-attr="aria-label:ed.help.aria"></button><title data-i18n="popup.title"></title>';
    applyI18n(document, appTranslator('en'));
    expect(document.documentElement.lang).toBe('en');
    expect(document.querySelector('h1')?.textContent).toBe('Editor mode');
    expect(document.querySelector('button')?.getAttribute('aria-label')).toBe('Keyboard shortcuts');
    expect(document.querySelector('title')?.textContent).toMatch(/^.+ - translation$/);
    applyI18n(document, appTranslator('fr'));
    expect(document.documentElement.lang).toBe('fr');
    expect(document.querySelector('h1')?.textContent).toBe('Mode éditeur');
  });
});

// --- Test « au mieux » : chaînes françaises en dur dans le TypeScript de l'extension et du mobile -------------------

const FRENCH_ACCENT = /[àâçéèêëîïôùûüÿœÀÂÇÉÈÊËÎÏÔÙÛ]/;
const FRENCH_WORDS =
  /(?<![\w-])(le|la|les|des|une|du|pour|avec|sans|vous|votre|vos|erreur|impossible|aucun|aucune|connexion|connectez|traduction|traduire|enregistr\w*|fermer|annuler|valider|bulle|bulles|chargement|mot de passe)(?![\w-])/i;

/** Chaînes tolérées : messages de développeur (jamais affichés à l'utilisateur) et motifs techniques. */
const ALLOWED = [
  /^élément #/, // `$` de l'éditeur : élément du HTML manquant (erreur de programmation)
  /^#\w+ introuvable$/, // popup, mobile : idem
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return name.endsWith('.ts') && !name.endsWith('.d.ts') ? [full] : [];
  });
}

/** Littéraux de chaîne et morceaux de gabarit du fichier, hors imports/exports et hors commentaires (analyse syntaxique). */
function stringLiterals(file: string): Array<{ text: string; line: number }> {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const found: Array<{ text: string; line: number }> = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      found.push({ text: node.text, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

describe('TypeScript de l’extension et du mobile : pas de texte français en dur (au mieux)', () => {
  const dirs = ['apps/extension/src', 'apps/mobile/src'].map((d) => join(repoRoot, d));
  const files = dirs.flatMap(sourceFiles);

  it('détecte des fichiers à analyser', () => {
    expect(files.length).toBeGreaterThan(20);
  });

  it('aucune chaîne ou gabarit ne contient de français affichable', () => {
    const offenders: string[] = [];
    for (const file of files) {
      for (const { text: raw, line } of stringLiterals(file)) {
        const text = raw.replace(/\/\*[\s\S]*?\*\//g, ''); // commentaires CSS des feuilles de style embarquées
        if (ALLOWED.some((re) => re.test(text))) continue;
        if (FRENCH_ACCENT.test(text) || FRENCH_WORDS.test(text)) offenders.push(`${relative(repoRoot, file).split(sep).join('/')}:${line}  ${JSON.stringify(text)}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('l’analyse repère bien un texte français (garde-fou du test)', () => {
    expect(FRENCH_ACCENT.test('Mode éditeur')).toBe(true);
    expect(FRENCH_WORDS.test('Se connecter pour traduire')).toBe(true);
    expect(FRENCH_WORDS.test('Cancel the request')).toBe(false);
  });
});
