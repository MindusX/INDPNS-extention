"""
api_research_routes.py — expose la recherche web EXISTANTE (web_search_tools) sur l'API publique v1.
POST /api/v1/research/search  {"query": "..."}   (clé API, scope write)
Les quotas quotidiens de web_search_tools (WEB_SEARCH_DAILY_LIMIT) restent appliqués par utilisateur.
"""
from flask import g

from api_public_routes import ApiValidationError, _json_body, api_error, api_success, endpoint


@endpoint(
    'POST', '/research/search', tag='Meta', scope='write', errors=(429, 502, 503),
    summary='Search the web',
    description='Runs the platform web search for your account and returns the sources.',
    body={'required': True,
          'fields': [{'name': 'query', 'type': 'string', 'required': True, 'description': '2 to 400 characters.'}],
          'example': {'query': 'flask blueprint documentation'}},
    response={'results': [{'title': 'Blueprints', 'url': 'https://flask.palletsprojects.com/', 'snippet': '...'}]},
)
def research_search():
    import web_search_tools

    query = str(_json_body().get('query') or '').strip()
    if not 2 <= len(query) <= 400:
        raise ApiValidationError('"query" must be 2 to 400 characters', details={'field': 'query'})
    res = web_search_tools.web_search({'query': query, 'max_results': 6}, g.api_user.id)
    if not res.get('success'):
        status = {'DAILY_LIMIT': 429, 'NOT_CONFIGURED': 503}.get(res.get('code'), 502)
        return api_error(res.get('error') or 'Search failed', status_code=status, error_code=res.get('code') or 'SEARCH_ERROR')
    results = [{'title': str(r.get('title') or r.get('url') or ''), 'url': str(r.get('url') or ''),
                'snippet': str(r.get('snippet') or r.get('content') or '')[:600]}
               for r in (res['data'].get('results') or [])
               if str(r.get('url') or '').startswith(('http://', 'https://'))]
    return api_success({'results': results, 'provider': res['data'].get('provider')})
