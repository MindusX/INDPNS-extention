# Documentation technique

## Navigation (2.2.0)
Une seule webview. `providers/pages.ts` fournit les lignes des espaces à partir des mêmes données que les anciennes vues ; la webview ne renvoie qu’un identifiant, l’extension choisit la commande. `media/nav.js` gère le menu et les pages ; la conversation est masquée, jamais reconstruite. Les réglages s’ouvrent dans l’éditeur natif de VS Code.
Limites : la recherche d’historique porte sur les titres des 100 dernières conversations ; il n’existe pas d’assistants personnalisés (ni dans l’extension, ni dans l’API).

## Audit 2.0.0 → 2.1.0
| Constat | Cause | Correction |
|---|---|---|
| Onglets « Untitled » | `showDocument()` pour les plans et rapports | fonction supprimée ; interface `Surface` |
| Chat rudimentaire et écrasé | texte brut, six vues dans un conteneur | nouvelle webview ; deux conteneurs |
| Activité de l’agent peu lisible | notifications et canal de sortie | cartes de tâche et d’approbation |
| Plan demandé pour une salutation | protocole de l’agent | `finish` direct autorisé |
| Compilation du dépôt en échec | `chatPanel.ts` V1 restant | supprimé (non référencé, remplacé par `chatViewProvider.ts`) |

Toutes les commandes 2.0.0 gardent leur identifiant. Les clés (SecretStorage), tâches et conversations serveur sont conservées.

## Affichage
`services/surface.ts` : les services parlent au chat (`say`, `note`, `approve`, `taskChanged`, `run`). Seule l’action explicite « Créer le fichier… » ouvre un fichier, après enregistrement sur disque.
Webview : CSP `default-src 'none'`, scripts avec nonce ; markdown-it (HTML désactivé, images désactivées), DOMPurify, highlight.js (copies dans `media/vendor/`, licences jointes). Les messages reçus sont validés par `parseMessage`.

## Audit de la V1
| Appel V1 | Constat dans MindusX/MindusAI |
|---|---|
| `POST /api/gemini/chat/message` + Bearer | protégé par session navigateur (`login_required`) : la clé est ignorée |
| `POST /api/forge/generate` | inexistant ; `/forge/generate` exige une session et pousse vers un dépôt Git |
| `POST /api/code/complete` | inexistant |
| `https://mindusforge.onrender.com` | absent du backend (domaine officiel : forge.indpns.com) |

## Routes utilisées (préfixe `/api/v1`, `Authorization: Bearer mf_…`)
| Méthode | Route | Droit |
|---|---|---|
| GET | /status, /openapi.json | public |
| GET | /me, /credits, /usage, /models | read |
| POST | /chat/completions | write |
| GET, POST | /chat/sessions | read, write |
| GET, PATCH, DELETE | /chat/sessions/{uuid} | read, write |
| POST | /chat/sessions/{uuid}/messages | write |
| POST | /research/search (correctif) | write |

## Modules
- `src/core/` : logique sans VS Code (sécurité, index, fichiers, protocole et boucle de l’agent, processus, budget).
- `src/api/` : client HTTP. `src/services/` : compte, agent, interface. `src/providers/` : chat, pages du menu, complétion. `src/commands/` : code, Git, terminal.

## Agent
Le modèle répond avec une action par requête (`<action name="…">`). L’extension valide, confirme, exécute, vérifie sur disque, et rédige le rapport à partir de ce journal réel.

## Fonctions nécessitant le backend
| Fonction | Manque côté serveur |
|---|---|
| Recherche web | route fournie dans `backend-patch/` |
| Exécution de code distante | aucune route ni service « Code Execution » réutilisable trouvé ; `backend_sandbox.py` sert aux tests de la Forge et ne doit pas être exposé tel quel |
| Streaming | pas de variante streaming de /chat/completions |
| Connexion par navigateur / OAuth | pas de flux pour application native ; clé API uniquement |
| Complétion dédiée rapide | pas de route ; utilise /chat/completions |
| Génération serveur vers GitHub | /forge/generate non exposée à l’API |

## Tests
Voir `RAPPORT_TESTS.md`. `npm test` : unitaires et intégration avec un faux VS Code et un faux serveur. `npm run test:ui` : webview dans Chromium.
`python3 test/contract_backend.py ../MindusAI` : client contre le code Flask réel (base, IA et recherche simulées).
