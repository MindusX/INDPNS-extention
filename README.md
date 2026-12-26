# Mindus Forge pour VS Code

Agent développeur IA connecté à votre compte Mindus Forge : chat, agent multi-fichiers avec prévisualisation, assistant de code, Git et terminal.

## Démarrage

1. Sur Mindus Forge, page **/api-keys**, créez une clé avec les droits **read** et **write**.
2. Ouvrez l’icône Mindus Forge dans la barre latérale, puis **Connecter mon compte** (ou palette → **Mindus Forge: Connect Account**). La clé est conservée dans le stockage sécurisé.
3. Écrivez votre message. **Entrée** envoie, **Maj+Entrée** ajoute une ligne, **Échap** annule.

Vous pouvez faire glisser la vue vers la barre latérale secondaire (à droite) pour garder l’explorateur ouvert.

## Navigation

Le chat occupe toute la vue. Le bouton **Menu** (☰) ouvre, un à la fois et dans le même panneau : **AI Agent** (nouvelle tâche, progression, résultats), **Project Explorer** (fichiers, recherche, frameworks), **Assistants** (code, tests, recherche web, terminal, Git), **Conversation History** (recherche par titre, reprise, renommage, suppression), **Account & Usage** et **Settings**. La flèche **Retour** ou **Échap** ramène à la conversation, laissée en l’état.

## Le panneau de conversation

- Markdown, code coloré avec **Copier** / **Insérer**, tableaux et liens.
- Historique : rouvrir, renommer, supprimer (avec confirmation).
- Contexte : fichier actif ou sélection, et jusqu’à 5 fichiers du projet.
- Modèle : liste réelle de votre compte, avec disponibilité et limites (info-bulle).
- Modes **Chat** et **Agent**.

Les réponses, plans et rapports s’affichent dans ce panneau : l’extension ne crée aucun document « Untitled ».

## Agent

Chaque tâche apparaît sous forme de carte : statut (Analyse, Plan préparé, En cours, Approbation nécessaire, Réussi, Échec, Annulé), plan, progression, fichiers modifiés (+/−) et commandes avec leur code de sortie. Les modifications et les commandes demandent votre **Approbation** ; **Voir le diff** ouvre la comparaison native. **Restaurer** annule les fichiers d’une tâche.

## Autres fonctions

| Fonction | Ce qu’elle fait |
|---|---|
| Assistant de code (clic droit) | Expliquer, corriger, refactoriser, optimiser, documenter, revoir, tests, conversion |
| Git | Statut, explication, vérification, commit confirmé, conflits, branches, pull request. Jamais de push ni de merge |
| Terminal | Commandes proposées puis confirmées ; lancement local des tests |
| Recherche web | Disponible après le correctif serveur `backend-patch/` |

Raccourcis (modifiables) : `Ctrl+Alt+M` chat, `Ctrl+Alt+G` générer un projet, `Alt+\` suggestion de code.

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
npm run test:ui   # nécessite Python + Playwright
npm run package   # crée releases/mindus-forge-<version>.vsix
```
