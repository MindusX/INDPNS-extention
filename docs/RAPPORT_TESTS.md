# Rapport de tests 2.2.0 (26 décembre 2026, Linux, Node 22)

| Vérification | Commande | Résultat |
|---|---|---|
| Compilation TypeScript stricte | `tsc -p scripts/check-offline.json` | sans erreur (types VS Code **minimaux écrits à la main**) |
| Unitaires et intégration | `node --test test/*.test.js` | 27 réussis, 0 échec |
| Interface dans Chromium (520 px et 260 px sombre, 300 px clair) | `python3 test/ui_test.py` | 150 vérifications réussies |
| Contrat avec le backend | `python3 test/contract_backend.py ../MindusAI` | CONTRAT OK |

Couvert : menu et six espaces, retour au chat avec conversation, brouillon et défilement conservés, envoi, annulation sans doublon, Markdown, XSS, CSP, validation des messages, absence de document Untitled, plan / approbation / refus / annulation / rapport de l’agent, diff, restauration, historique, connexion et erreurs API, secrets masqués, fichiers sensibles, traversée de chemins, commandes dangereuses.

## Non testé
- Dans un vrai VS Code (VS Code est remplacé par un module simulé) ; thèmes réels, lecteur d’écran, raccourcis.
- Windows et macOS (un workflow CI est fourni mais n’a pas été exécuté).
- `npm install` / `npm run compile` avec `@types/vscode` officiel (pas d’accès aux paquets).
- Serveur de production, vrais modèles, débit réel de crédits.
