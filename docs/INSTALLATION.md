# Installation et publication

## Installer le VSIX
VS Code → Extensions → menu `…` → **Installer à partir d’un VSIX…** (ou `code --install-extension mindus-forge-2.2.0.vsix`).

## Connecter à Mindus Forge sur Render
- Adresse par défaut : `https://forge.indpns.com`. `mindushub.onrender.com` redirige les lectures vers ce domaine : gardez le domaine officiel.
- Autre serveur : réglage `mindus-forge.apiUrl` (HTTPS).
- Vérification : ouvrez `https://forge.indpns.com/api/v1/status` dans un navigateur. Un serveur Render en veille peut mettre une minute à répondre.

## Vérifier avant publication (obligatoire)
1. `npm install && npm test` — compile avec les types officiels `@types/vscode`, ce qui n’a pas été fait ici.
2. `code --install-extension releases/mindus-forge-2.2.0.vsix`, rechargez VS Code, puis essayez : connexion, chat, « qui es-tu ? » en mode Agent, une tâche sur un projet de test (approuver, refuser, voir le diff, restaurer), correction d’une sélection, thème clair, panneau étroit, chaque entrée du menu puis retour au chat.
3. Contrôlez qu’aucun onglet « Untitled » n’apparaît.

## Mettre à jour le Marketplace
L’extension est déjà publiée sous `mindusforge.mindus-forge`. Sur https://marketplace.visualstudio.com/manage, menu `…` de l’extension → **Update**, puis envoyez le VSIX 2.2.0. Rien n’est publié automatiquement.
Le fichier `.github/workflows/ci.yml` lance les tests sous Linux, Windows et macOS à chaque envoi sur GitHub.

## Appliquer le correctif serveur (recherche web, facultatif)
Dans MindusX/MindusAI :
1. Copiez `backend-patch/api_research_routes.py` à la racine.
2. Appliquez `backend-patch/app.py.diff` (une ligne d’import avant l’enregistrement de `api_public_bp`).
3. Redéployez sur Render.

## Variables d’environnement côté backend
Aucune n’est obligatoire pour l’extension. Facultatives, déjà gérées par le backend :
`API_CHAT_DEFAULT_MODEL`, `API_CHAT_FREE_DAILY_REQUESTS`, `API_CHAT_PAID_DAILY_REQUESTS`, `API_CHAT_LIMITS_JSON`,
`API_CHAT_*_BUDGET_EUR`, `PUBLIC_BASE_URL`, `WEB_SEARCH_DAILY_LIMIT`, `TAVILY_API_KEY`, `SERPER_API_KEY` (recherche).
