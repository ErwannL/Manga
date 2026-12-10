# Essai réel du pipeline (lot 305)

Essai de bout en bout du pipeline sur de vraies pages de webtoons, avec le vrai modèle, plafonné à 0,10 € au total.
Aucune image ni aucun texte tiers n'est conservé dans le dépôt : les tests du lot utilisent uniquement des fixtures synthétiques.

## Périmètre

- Pages issues de plateformes officielles, langues testées : ko, en, zh-Hant.
- Japonais : non testé (images protégées).
- Traduction vers le français et vers l'anglais, avec et sans mémoire de série.

## Résultats

| Sujet | Constat | Correction (lot 305) |
|---|---|---|
| Coût | ≈ 507 µ€ par page (tranche) en moyenne mesurée, soit environ 0,0005 € | Le recouvrement des tranches passe de 12 % à 25 % : environ +15 % de tranches sur une longue bande, à prendre en compte dans le prix. |
| Bulles en double | Une même bulle vue dans le recouvrement de deux tranches apparaissait deux fois (boîtes recouvertes à > 75 %, textes lus différemment). | Dédoublonnage à la fusion : IoU > 0,5, ou centre dans la boîte de l'autre avec un texte court à une confusion près. |
| JSON invalide du modèle | Une tranche pouvait être réessayée puis facturée plusieurs fois, et la page restait partielle. | Analyse tolérante (clôtures, texte autour, virgules finales), puis au plus un nouvel essai plus strict ; sinon erreur `PIPELINE_BAD_OUTPUT`. Chaque appel est journalisé. |
| Confusions d'OCR en coréen | Un terme du glossaire lu avec une syllabe fausse n'était pas reconnu (ex. une syllabe voisine). | Étape post-OCR : rapprochement des quasi-correspondances (distance 1, terme de 2 caractères ou plus) des termes de la série, consigné dans `corrections`. |
| Texte au bord d'une tranche | Un texte coupé par le bord d'une tranche pouvait être lu partiellement. | Recouvrement porté à au moins 0,35 × la largeur de la bande (une grande bulle tient entière dans la tranche voisine). |

## Proposition de tarifs (proposition, à valider)

Proposition fondée sur le coût mesuré (≈ 507 µ€ par page) ; à valider avant toute publication. Le site continue d'afficher « à venir » : aucun prix n'y est modifié.

| Offre | Prix | Pages incluses |
|---|---|---|
| Gratuit | 0 € | 15 pages / mois |
| Mensuel | 7,99 € TTC | 600 pages / mois |
| Annuel | 79 € TTC | 600 pages / mois |
| Pack | 3,99 € | 200 pages |
| Pack | 14,99 € | 1 000 pages |
| Pack | 59 € | 5 000 pages |

Pas d'achat à vie incluant des traductions illimitées (voir le modèle économique du projet).
