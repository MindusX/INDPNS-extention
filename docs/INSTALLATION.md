# Installation et publication

## Installer le VSIX
VS Code → Extensions → menu `…` → **Installer à partir d’un VSIX…** (ou `code --install-extension mindus-forge-2.0.0.vsix`).

## Connecter à Mindus Forge sur Render
- Adresse par défaut : `https://forge.indpns.com`. `mindushub.onrender.com` redirige les lectures vers ce domaine : gardez le domaine officiel.
- Autre serveur : réglage `mindus-forge.apiUrl` (HTTPS).
- Vérification : ouvrez `https://forge.indpns.com/api/v1/status` dans un navigateur. Un serveur Render en veille peut mettre une minute à répondre.

## Vérifier avant publication (obligatoire)
1. `npm install && npm test` — compile avec les types officiels `@types/vscode`, ce qui n’a pas pu être fait hors ligne.
2. Installez le VSIX et essayez : connexion, chat, une tâche agent sur un projet de test, restauration, correction d’une sélection, commit.

## Publier sur le Marketplace
1. Vérifiez que l’éditeur `mindusforge` vous appartient : https://marketplace.visualstudio.com/manage
2. Vérifiez dans package.json le champ `repository` (il pointe vers MindusX/MindusAI ; mettez le dépôt de l’extension si différent).
3. Suivez la documentation officielle « Publishing Extensions » (authentification puis `npx @vscode/vsce publish`).

## Appliquer le correctif serveur (recherche web, facultatif)
Dans MindusX/MindusAI :
1. Copiez `backend-patch/api_research_routes.py` à la racine.
2. Appliquez `backend-patch/app.py.diff` (une ligne d’import avant l’enregistrement de `api_public_bp`).
3. Redéployez sur Render.

## Variables d’environnement côté backend
Aucune n’est obligatoire pour l’extension. Facultatives, déjà gérées par le backend :
`API_CHAT_DEFAULT_MODEL`, `API_CHAT_FREE_DAILY_REQUESTS`, `API_CHAT_PAID_DAILY_REQUESTS`, `API_CHAT_LIMITS_JSON`,
`API_CHAT_*_BUDGET_EUR`, `PUBLIC_BASE_URL`, `WEB_SEARCH_DAILY_LIMIT`, `TAVILY_API_KEY`, `SERPER_API_KEY` (recherche).
