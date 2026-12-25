# Changelog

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
