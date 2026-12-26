# Compatibilité API (2.1.0)

Vérifiée contre MindusX/MindusAI, commit e53709c, avec `python3 test/contract_backend.py` : vrai code Flask des routes, base de données, IA et recherche simulées. Le serveur en production n’a pas été appelé.

La 2.1.0 utilise les mêmes routes que la 2.0.0 (voir `TECHNIQUE.md`). **Aucune modification du backend n’est requise.**

| Demande | État | Raison |
|---|---|---|
| Streaming / affichage progressif | non disponible | l’API répond d’un bloc ; rien n’est simulé |
| Nom du fournisseur du modèle | non affiché | `/models` ne le publie pas |
| Exécution de code distante | non disponible | aucune route |
| Recherche web | facultative | correctif `backend-patch/` à appliquer |
| Annulation | côté extension | le serveur peut avoir déjà traité et compté la requête |

## Modifications backend proposées
1. Recherche web : `backend-patch/` (inchangé depuis la 2.0.0).
2. Facultatif, non fourni : variante streaming de `/chat/completions`, exécution de code isolée, champ fournisseur dans `/models`.
