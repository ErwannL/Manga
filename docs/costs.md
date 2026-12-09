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
