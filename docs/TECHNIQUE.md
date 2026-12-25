# Documentation technique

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
- `src/api/` : client HTTP. `src/services/` : compte, agent, interface. `src/providers/` : chat, complétion, arbres. `src/commands/` : code, Git, terminal.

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
`npm test` : unitaires et intégration avec un faux VS Code et un faux serveur.
`python3 test/contract_backend.py ../MindusAI` : client contre le code Flask réel (base, IA et recherche simulées).
