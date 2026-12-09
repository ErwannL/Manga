# Coûts IA du pipeline

## Grille tarifaire

Source : page tarifs officielle d'Anthropic, relevée le **2026-12-09**, en USD par million de tokens.
Table dans `packages/pipeline/src/adapters/pricing.ts` (`MODEL_PRICES_USD`).

| Modèle | Entrée | Sortie |
|---|---|---|
| `claude-sonnet-5-5` | 2 $ | 10 $ |
| `claude-haiku-5-5` | 0,10 $ | 0,50 $ |
| `claude-opus-5-5` | 4 $ | 20 $ |

Conversion en euros : `USD_EUR_RATE` (défaut `0.92`, indicatif, à ajuster). Un modèle absent de la table lève une erreur
explicite, sauf si `ANTHROPIC_PRICE_INPUT_USD_PER_MTOK` et `ANTHROPIC_PRICE_OUTPUT_USD_PER_MTOK` (USD/M tokens) sont définies.
Les coûts sont arrondis au micro-EUR supérieur.

L'ancien tarif provisoire (3 / 15 par M tokens, appliqué tel quel en EUR) surestimait le coût.

## Essai réel `fixtures/results/anthropic-fr.json` (claude-sonnet-5-5, 4 pages)

Tokens relevés dans le fichier de résultats (inchangé : il garde le coût historique de 41 784 micro-EUR calculé avec l'ancien tarif).
Recalcul avec la grille ci-dessus, taux 0,92, par page (somme des 2 appels de la page, arrondi au micro-EUR supérieur) :

| Page | Tokens entrée | Tokens sortie | Coût USD | Coût Sonnet 5.5 (micro-EUR) | Ancien (micro-EUR) | Estimation Haiku 5.5 (micro-EUR) |
|---|---|---|---|---|---|---|
| page-01-ja | 1 502 | 349 | 0,006494 | 5 975 | 9 741 | 299 |
| page-02-ko | 1 676 | 349 | 0,006842 | 6 295 | 10 263 | 315 |
| page-03-zh | 1 849 | 343 | 0,007128 | 6 558 | 10 692 | 328 |
| page-04-en | 2 011 | 337 | 0,007392 | 6 801 | 11 088 | 341 |
| **Total** | 7 038 | 1 378 | 0,027856 | **25 629** (0,0256 EUR) | 41 784 | **1 283** (0,0013 EUR) |

Soit environ 0,0064 EUR par page avec Sonnet 5.5 (contre 0,0105 EUR avec l'ancien tarif) et environ 0,00032 EUR par page avec
Haiku 5.5 (estimation sur les mêmes tokens ; la qualité d'OCR et de traduction de Haiku n'a pas été mesurée).

## Comparaison Sonnet 5.5 / Haiku 5.5 sur l'essai mémoire de série (9 déc. 2026)

Même essai (`@manga/memory-trial`, 3 chapitres CC0, 6 pages, 12 appels, un seul passage chacun).

| Modèle | Tokens entrée / sortie | Coût | Terme verrouillé constant | OCR | Façon de parler |
|---|---|---|---|---|---|
| claude-sonnet-5-5 | 11 652 / 2 282 | 42 439 µ€ (0,042 €) | oui (3/3) | exact | vouvoiement de Kotetsu tenu partout |
| claude-haiku-5-5 | 11 648 / 7 261 | 4 420 µ€ (0,0044 €) | oui (3/3) | exact | 2 écarts : Kotetsu tutoie une fois (ch. 1), une réplique de Mio prend le registre de Kotetsu (ch. 2) |

Haiku coûte environ 10 fois moins. La différence de sortie vient de la réflexion adaptative, active par défaut sur Haiku 5.5. La qualité est un peu en retrait sur la cohérence de voix des personnages, qui est notre différenciateur. Résultats bruts : `packages/memory-trial/fixtures/results/memory-trial-haiku.json`. Le modèle par défaut reste Sonnet tant que Fable n'a pas tranché.

## Réduction de l'image avant envoi (carte 268)

Les tokens image représentent le premier poste de coût d'entrée : environ largeur × hauteur / 750, plafonnés côté API
au-delà d'environ 1568 px de côté long (le fournisseur réduit lui-même, mais on a alors déjà payé l'envoi, le décodage et la latence).
L'extension réduit donc l'image dans le navigateur (`OffscreenCanvas`, content script) **avant** l'appel :

- côté long <= `maxImageLongSide` (réglage `chrome.storage.local`, défaut **1568**, borné entre 256 et 4096) ; ratio conservé ; jamais d'agrandissement
  (une image déjà assez petite part avec ses octets d'origine) ;
- format : le plus léger entre PNG et WebP (qualité 0,9), ou JPEG (0,9) si le navigateur ne sait pas encoder en WebP ;
- la clé du cache local reste calculée sur les octets d'**origine** (stable quel que soit le réglage) ;
- les bulles et polygones renvoyés sont relatifs (0..1) : l'overlay et l'éditeur les appliquent tels quels à l'image d'origine ;
- les dimensions d'origine sont envoyées à l'API (`originalSize`, informatif, journalisé) ;
- garde-fou API : au-delà de `MAX_IMAGE_LONG_SIDE_PX` (défaut 4096, `.env.example`), `413 IMAGE_TOO_LARGE`, sans quota consommé ni appel IA.

Mesure : `npm run measure:downscale -w @manga/extension` (Chromium Playwright, aucun appel IA ; vrai code de l'extension, pages synthétiques
CC0 générées par le script : cases, trame de points, bulles). Relevé du 2026-12-09 :

| Page générée | Avant : octets | Avant : tokens (formule brute) | Avant : tokens (plafonnés côté API) | Après : dimensions | Après : octets | Après : tokens | Format | Gain octets |
|---|---|---|---|---|---|---|---|---|
| 1600×2400 PNG | 1 025 868 | 5 120 | 2 185 | 1045×1568 | 462 140 | 2 185 | WebP | 55 % |
| 2400×3600 PNG | 1 843 459 | 11 520 | 2 185 | 1045×1568 | 470 098 | 2 185 | WebP | 74 % |
| 800×1200 PNG | 216 683 | 1 280 | 1 280 | 800×1200 | 216 683 | 1 280 | PNG (inchangée) | 0 % |

Lecture honnête : face au plafond côté API, le nombre de tokens facturés est le même (2 185) ; le gain réel est sur les **octets** envoyés
(-55 % à -74 %, donc latence et marge sous la limite de 8 Mo) et sur la **formule brute** si un fournisseur ou un modèle ne réduisait pas
lui-même (5 120 -> 2 185 tokens, soit -57 % pour une page 1600×2400). En euros d'entrée image seule (taux 0,92) : Sonnet 5.5 (2 $/M)
9 421 µ€ -> 4 021 µ€ par page en formule brute ; Haiku 5.5 (0,10 $/M) 471 µ€ -> 201 µ€. Le total d'une page (texte, sortie) est dans les tableaux ci-dessus.
Les tokens image estimés sont une formule, pas une facture : les vrais tokens sont journalisés par le journal des coûts IA.
