# Mindus Forge pour VS Code

Agent développeur IA connecté à votre compte Mindus Forge : chat, agent multi-fichiers avec prévisualisation, assistant de code, Git et terminal.

## Démarrage

1. Sur Mindus Forge, page **/api-keys**, créez une clé avec les droits **read** et **write**.
2. Dans VS Code : palette → **Mindus Forge: Connexion**, puis collez la clé (elle va dans le stockage sécurisé).
3. Ouvrez l’icône Mindus Forge dans la barre latérale.

## Fonctions

| Section | Ce qu’elle fait |
|---|---|
| Mindus Chat | Conversations enregistrées sur votre compte ; « Fichier actif » joint le fichier ou la sélection ; « Agent » lance une tâche |
| AI Agent | Plan à approuver, modifications comparées avant écriture, commandes confirmées, historique, reprise, restauration |
| Project Explorer | Fichiers, frameworks détectés, recherche de fonctions et classes |
| Code Assistant | Expliquer, corriger, refactoriser, optimiser, documenter, revoir, tests, conversion (menu clic droit) |
| Git Assistant | Explication, vérification, message et commit confirmé, conflits, branches, pull request. Jamais de push ni de merge |
| Terminal / Exécution | Commandes proposées puis confirmées ; lancement local des tests |
| Web Research | Disponible après le correctif serveur `backend-patch/` |
| Account & Usage | Abonnement, crédits, consommation, choix du modèle |

Complétion : **Alt+\\** (ou `mindus-forge.completion.mode: auto`). Raccourcis : `Ctrl+Shift+G` générer un projet, `Ctrl+Shift+M` chat (ils remplacent les raccourcis VS Code Git et Problèmes).

## Limites connues

- L’API ne propose pas de streaming : les réponses arrivent d’un bloc.
- Chaque étape de l’agent est une requête. Un compte gratuit a, par défaut, 30 requêtes API par jour.
- Les modèles limitent l’entrée et la sortie : les gros fichiers sont lus par tranches et les gros projets traités progressivement.
- Pas d’exécution de code distante : l’API n’en publie pas.
- L’agent travaille dans le premier dossier de l’espace de travail ; fichiers de plus de 256 Ko ignorés.
- La liste des commandes bloquées est un filet, pas une garantie : lisez chaque commande avant de confirmer.

## Confidentialité

Palette → **Mindus Forge: Confidentialité**. Les `.env`, clés et certificats ne sont pas transmis ; les secrets reconnus sont masqués (détection non infaillible).

## Développement

```bash
npm install
npm test
npm run package   # crée le .vsix
```
