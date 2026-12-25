#!/usr/bin/env python3
"""Test de contrat : python3 test/contract_backend.py /chemin/vers/MindusAI
Utilise le code RÉEL de api_public_routes, api_chat, model_catalog, api_keys_handlers et du correctif.
Simulés : la base de données, le portefeuille, le fournisseur IA et la recherche web."""
import hashlib, os, subprocess, sys, threading, types, uuid
from datetime import datetime
from pathlib import Path

here = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(Path(sys.argv[1]).resolve()), str(here / 'backend-patch')]
for var in ('OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GROQ_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'MISTRAL_API_KEY', 'INDPNSAI_API_KEY'):
    os.environ.setdefault(var, 'cle-factice-de-test')

KEY = 'mf_' + 'c' * 40
NOW = datetime.now()


class Col:
    def desc(self): return None
    def asc(self): return None


class Query:
    def __init__(self, rows, store): self.rows, self.store = rows, store
    def filter_by(self, **kw): return Query([r for r in self.rows if all(getattr(r, k, None) == v for k, v in kw.items())], self.store)
    def first(self): return self.rows[0] if self.rows else None
    def get(self, i): return next((r for r in self.rows if r.id == i), None)
    def order_by(self, *_): return self
    def offset(self, n): return Query(self.rows[n:], self.store)
    def limit(self, n): return Query(self.rows[:n], self.store)
    def all(self): return list(self.rows)
    def count(self): return len(self.rows)
    def delete(self, **_):
        for r in self.rows: self.store.remove(r)
        return len(self.rows)


class Meta(type):
    @property
    def query(cls): return Query(list(cls.store), cls.store)


def model(name, **cols):
    def init(self, **kw):
        self.__dict__.update(kw)
    return Meta(name, (), {'__init__': init, 'store': [], 'created_at': Col(), 'updated_at': Col(), 'timestamp': Col(), **cols})


User, ApiKey, Subscription, ChatSession, ChatMessage, ApiUsageLog = (
    model(n) for n in ('User', 'ApiKey', 'Subscription', 'ChatSession', 'ChatMessage', 'ApiUsageLog'))
User.__getattr__ = lambda self, _name: None


class DB:
    class session:
        @staticmethod
        def add(o):
            if isinstance(o, ChatSession):
                o.id, o.session_uuid, o.is_active = len(o.store) + 1, str(uuid.uuid4()), True
                o.created_at = o.updated_at = NOW
            type(o).store.append(o)
        @staticmethod
        def commit(): pass
        @staticmethod
        def rollback(): pass
        @staticmethod
        def delete(o): type(o).store.remove(o)
        @staticmethod
        def execute(*_): pass


def module(name, **attrs):
    m = types.ModuleType(name); m.__dict__.update(attrs); sys.modules[name] = m


module('models', db=DB, User=User, ApiKey=ApiKey, Subscription=Subscription, ChatSession=ChatSession,
       ChatMessage=ChatMessage, ApiUsageLog=ApiUsageLog, Notification=model('Notification'))
User.store.append(User(id=1, name='Ana', username='ana', email='a@x.fr', custom_email=None, email_configured=True, platform='github',
                       platform_id='1', avatar_url=None, profile_url=None, access_token=None, refresh_token=None, is_active=True, created_at=NOW))
ApiKey.store.append(ApiKey(id=1, user_id=1, name='k', hashed_key=hashlib.sha256(KEY.encode()).hexdigest(), status='active', scopes='read,write',
                           created_at=NOW, last_used=None))
sub = Subscription(id=1, user_id=1, forge_credits=5, plan_type='free_tier', plan_status='active')
Subscription.store.append(sub)


class Resp:
    status_code, text = 200, ''
    def json(self): return {'choices': [{'message': {'content': 'réponse simulée'}, 'finish_reason': 'stop'}]}


class Engine:
    http_client = types.SimpleNamespace(post=lambda *a, **k: Resp())
    def _get_provider_chain(self, _): return []
    def _build_provider_request(self, *a, **k): return {'url': 'x', 'payload': {}, 'headers': {}}


def save(app, uid, conv, role, content, files=''):
    ChatMessage.store.append(ChatMessage(id=len(ChatMessage.store) + 1, user_id=int(uid), conversation_id=conv, role=role,
                                         content=content, files_data=files, timestamp=NOW))
    return True


module('handlers', get_chat_engine=lambda: Engine(), save_chat_message=save,
       get_conversation_history=lambda app, uid, conv, limit=60: [])
module('credits_wallet', _skip=lambda *a: False, _get_subscription=lambda u: sub, action_cost=lambda *_: 1,
       spend_credits=lambda *a, **k: {'ok': True, 'charged': 0})
module('web_search_tools', web_search=lambda args, uid: {'success': True, 'data': {'provider': 'simulé', 'results': [
    {'title': 'Exemple', 'url': 'https://example.com', 'snippet': 's'}]}})

from flask import Flask  # noqa: E402
import api_keys_handlers  # noqa: E402
api_keys_handlers.User, api_keys_handlers.ApiKey = User, ApiKey
api_keys_handlers.update_last_access = lambda *a: None
import api_public_routes  # noqa: E402
import api_research_routes  # noqa: E402,F401
from werkzeug.serving import make_server  # noqa: E402

app = Flask(__name__)
app.register_blueprint(api_public_routes.api_public_bp)
server = make_server('127.0.0.1', 0, app, threaded=True)
threading.Thread(target=server.serve_forever, daemon=True).start()
code = subprocess.run(['node', str(here / 'test/contract.js'), f'http://127.0.0.1:{server.server_port}', KEY], timeout=60).returncode
server.shutdown()
sys.exit(code)
