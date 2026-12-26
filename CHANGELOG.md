# Changelog

## 2.2.0
### Modifié
- Une seule vue « Mindus Chat » : la seconde icône « Mindus Forge : outils » et ses cinq sections sont remplacées par un menu dans l’en-tête du chat.
- AI Agent, Project Explorer, Assistants, Conversation History, Account & Usage et Settings s’ouvrent dans le même panneau, avec retour au chat.
### Ajouté
- Recherche par titre dans l’historique, recherche de fichiers et de symboles dans le panneau, page des réglages.
### Corrigé
- Suppression de l’ancien fichier `src/webview/chatPanel.ts`, revenu dans le dépôt et empêchant la compilation.

## 2.1.0
### Corrigé
- Les plans, réponses, rapports et analyses n’ouvrent plus d’onglets « Untitled » : tout s’affiche dans le chat.
- Une question simple posée en mode Agent reçoit une réponse directe, sans plan à approuver.
- La vue Chat n’est plus écrasée par les cinq autres vues, placées sous une seconde icône « Mindus Forge : outils ».
- Le dépôt compile à nouveau : l’ancien fichier `src/webview/chatPanel.ts`, inutilisé, est supprimé.
### Ajouté
- Nouveau panneau : historique, Markdown sécurisé, coloration syntaxique, copie, pièces jointes, sélecteur de modèle, annulation.
- Cartes de tâche de l’agent et cartes d’approbation avec diff, lignes ajoutées et supprimées.
- Commandes Open Agent, Review Changes, Cancel Generation, historique, Git : statut.
- Brouillon conservé quand la vue est masquée ; une nouvelle tentative pour les lectures en cas de coupure réseau.
### Modifié
- Raccourcis : `Ctrl+Alt+M` (au lieu de `Ctrl+Shift+M`) et `Ctrl+Alt+G` (au lieu de `Ctrl+Shift+G`), pour ne plus masquer ceux de VS Code.
- Certains titres de commandes sont en anglais ; leurs identifiants ne changent pas.
- Les approbations se font dans le chat au lieu de fenêtres surgissantes (sauf suppression, restauration et commit).

## 2.0.0
### Corrigé
- Chat et analyse : utilisaient des routes à session navigateur qui refusent les clés API.
- Génération de projet : la route appelée (`/api/forge/generate`) n’existe pas ; elle passe désormais par l’agent, dans votre dossier.
- Autocomplétion : la route `/api/code/complete` n’existe pas ; `getCompletion()` ne recevait pas l’AbortSignal (erreur de compilation).
- Analyse : le HTML du résultat n’était pas échappé.
- Adresse par défaut : `https://forge.indpns.com`.
### Ajouté
- Barre latérale, agent avec tâches et restauration, assistant de code, Git, terminal, index de projet, SecretStorage.
### Modifié
- La clé API des réglages est migrée vers le stockage sécurisé. Dépendance `axios` supprimée.
- L’analyse s’affiche dans un document Markdown ; le chat est dans la barre latérale.
