#!/usr/bin/env python3
"""Test de l'interface du chat dans Chromium (Playwright), avec le HTML réel de l'extension et sa CSP.
Usage : npm run compile && python3 test/ui_test.py [dossier_des_captures]"""
import json, shutil, subprocess, sys, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parent.parent
work = Path(tempfile.mkdtemp())
shots = Path(sys.argv[1]) if len(sys.argv) > 1 else work
shots.mkdir(parents=True, exist_ok=True)
shutil.copytree(root / 'media', work / 'media')

# HTML produit par le vrai fournisseur de vue.
dump = """
const mock = require('./test/vscode-mock');
const { ChatViewProvider } = require('./out/providers/chatViewProvider');
const p = new ChatViewProvider(mock.context(), { onDidChange() {}, models: [] }, { onDidChange() {}, tasks: [] });
process.stdout.write(p.html({ cspSource: 'file:', asWebviewUri: u => 'media/' + u.fsPath.split('media/').pop() }, mock.vscode.Uri.file('/x/media')));
"""
html = subprocess.run(['node', '-e', dump], cwd=root, capture_output=True, text=True, check=True).stdout

DARK = dict(bg='#181818', fg='#cccccc', muted='#9d9d9d', input='#313131', border='#3c3c3c', button='#0078d4', card='#1f1f1f')
LIGHT = dict(bg='#f8f8f8', fg='#3b3b3b', muted='#6e6e6e', input='#ffffff', border='#cecece', button='#005fb8', card='#ffffff')

def theme(c):
    return (":root{--vscode-font-family:system-ui,sans-serif;--vscode-font-size:13px;--vscode-editor-font-family:monospace;"
            f"--vscode-sideBar-background:{c['bg']};--vscode-foreground:{c['fg']};--vscode-descriptionForeground:{c['muted']};"
            f"--vscode-input-background:{c['input']};--vscode-input-foreground:{c['fg']};--vscode-input-border:{c['border']};"
            f"--vscode-panel-border:{c['border']};--vscode-button-background:{c['button']};--vscode-button-foreground:#fff;"
            f"--vscode-editorWidget-background:{c['card']};--vscode-textCodeBlock-background:{c['card']};--vscode-editor-background:{c['card']}}}"
            f"body{{background:{c['bg']}}}")

def state(**extra):
    return dict(type='state', connected=True, busy=False, label='', title='Essai', model='', attachments=[], activeFile='src/app.py',
                models=[dict(id='a', name='Modèle A', info='gratuit', available=True), dict(id='b', name='Modèle B', info='pro', available=False)], **extra) if not extra else \
        {**state(), **extra}

MARKDOWN = """# Titre

Un [lien](https://example.com) et **gras**.

- un
- deux

| A | B |
|---|---|
| 1 | 2 |

```js
const x = 1; // commentaire
```

<img src=x onerror="window.pwned=1"><script>window.pwned=2</script>
[piège](javascript:alert(1))
"""
checks = 0
def until(page, expression):  # wait_for_function utilise eval, interdit par la CSP testée
    for _ in range(100):
        if page.evaluate(expression):
            return
        page.wait_for_timeout(50)
    raise AssertionError(expression)

def check(ok, label):
    global checks
    assert ok, label
    checks += 1
    print('ok -', label)

with sync_playwright() as pw:
    browser = pw.chromium.launch()
    for name, colors, width in (('large-sombre', DARK, 520), ('etroit-sombre', DARK, 260), ('etroit-clair', LIGHT, 300)):
        (work / 'theme.css').write_text(theme(colors), encoding='utf-8')
        (work / 'index.html').write_text(html.replace('</head>', '<link rel="stylesheet" href="theme.css"></head>'), encoding='utf-8')
        page = browser.new_page(viewport=dict(width=width, height=820))
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: m.type == 'error' and errors.append(m.text))
        page.add_init_script("window.sent=[];window.acquireVsCodeApi=()=>({postMessage:m=>window.sent.push(m),getState:()=>undefined,setState(){}});")
        page.goto((work / 'index.html').as_uri())
        post = lambda m: page.evaluate('m => window.postMessage(m, "*")', m)
        sent = lambda: page.evaluate('window.sent')
        post(state()); post(dict(type='reset', items=[]))
        page.wait_for_selector('.welcome')
        check(sent()[0] == {'type': 'ready'}, f'{name} : chargement')
        page.fill('#input', 'ligne 1'); page.press('#input', 'Shift+Enter'); page.keyboard.type('ligne 2')
        check(page.input_value('#input') == 'ligne 1\nligne 2', f'{name} : Maj+Entrée ajoute une ligne')
        page.press('#input', 'Enter')
        check(sent()[-1] == {'type': 'send', 'text': 'ligne 1\nligne 2', 'agent': False, 'activeFile': False}, f'{name} : Entrée envoie')
        post(state(busy=True, label='Génération de la réponse…'))
        page.wait_for_selector('#stop', state='visible')
        page.press('#input', 'Escape')
        check(sent()[-1] == {'type': 'stop'}, f'{name} : Échap annule')
        post(state())
        post(dict(type='item', item=dict(id='1', kind='user', text='Montre un exemple')))
        post(dict(type='item', item=dict(id='2', kind='assistant', text=MARKDOWN)))
        page.wait_for_selector('.md table')
        check(page.locator('.md .hljs-keyword').count() >= 1, f'{name} : coloration syntaxique')
        check(page.evaluate('window.pwned') is None and page.locator('.md img, .md script, a[href^="javascript"]').count() == 0, f'{name} : XSS neutralisé')
        page.click('.code button >> text=Copier')
        check(sent()[-1] == {'type': 'copy', 'text': 'const x = 1; // commentaire'}, f'{name} : copie du code')
        page.click('.md a >> text=lien')
        check(sent()[-1] == {'type': 'link', 'id': 'https://example.com'}, f'{name} : lien ouvert par l’extension')
        page.screenshot(path=str(shots / f'{name}-reponse.png'))
        post(dict(type='reset', items=[]))
        task = dict(id='t1', goal='Ajouter la validation du formulaire', state='running', status='Approbation nécessaire', steps=2,
                    plan='1. Lire `app.py`\n2. Ajouter la validation', log=['Lecture de app.py'], files=[dict(path='app.py', added=2, removed=1)], commands=[])
        post(dict(type='item', item=dict(id='u', kind='user', text=task['goal'])))
        post(dict(type='item', item=dict(id='k', kind='task', task=task)))
        post(dict(type='item', item=dict(id='ap', kind='approval', approval=dict(title='Modifier app.py ?', ok='Appliquer', status='pending', viewId='v1',
             diff=dict(added=2, removed=1, truncated=False, lines=[dict(t=' ', s='def save(data):'), dict(t='-', s='    store(data)'), dict(t='+', s='    check(data)'), dict(t='+', s='    store(data)')])))))
        page.wait_for_selector('.card.approval')
        page.screenshot(path=str(shots / f'{name}-agent.png'))
        page.click('text=Voir le plan')
        check(page.locator('.card.task details[open] li >> text=Ajouter la validation').count() == 1, f'{name} : plan dépliable')
        page.click('button >> text=Voir le diff')
        check(sent()[-1] == {'type': 'action', 'id': 'v1'}, f'{name} : voir le diff')
        page.click('button >> text=Appliquer')
        check(sent()[-1] == {'type': 'approve', 'id': 'ap', 'ok': True}, f'{name} : approuver')
        page.click('button >> text=Refuser')
        check(sent()[-1] == {'type': 'approve', 'id': 'ap', 'ok': False}, f'{name} : refuser')
        # ---- Menu unique et espaces ----
        post(dict(type='reset', items=[dict(id=f'm{i}', kind='user', text=f'message {i}') for i in range(30)]))
        until(page, "document.querySelectorAll('#log .msg').length === 30")
        page.fill('#input', 'brouillon')
        page.evaluate("document.getElementById('log').scrollTop = 120")
        check(page.is_hidden('#menu') and page.is_hidden('#page'), f'{name} : seul le chat au départ')
        rows = [dict(label='Code Assistant', icon='code', open=True, children=[dict(id='r1', label='Expliquer', icon='question')]),
                dict(label='Git Assistant', icon='git', children=[dict(id='r2', label='Statut', icon='info')]),
                dict(label='Serveur', icon='edit', id='r3', description='https://forge.indpns.com')]
        for target, title in (('agent', 'AI Agent'), ('project', 'Project Explorer'), ('assistants', 'Assistants'),
                              ('history', 'Conversation History'), ('account', 'Account & Usage'), ('settings', 'Settings')):
            page.click('#menuButton')
            check(page.locator('#menu [role=menuitem]').count() == 6, f'{name} : six entrées')
            if target == 'agent':
                page.screenshot(path=str(shots / f'{name}-menu.png'), animations='disabled')
            page.click(f'#menu [data-page={target}]')
            check(page.is_hidden('#menu') and page.is_hidden('#log') and page.is_hidden('footer') and page.is_visible('#back')
                  and page.inner_text('#pageTitle') == title and sent()[-1] == {'type': 'nav', 'page': target}, f'{name} : espace {title}')
            data = dict(type='page', page=target)
            if target == 'agent':
                data.update(tasks=[dict(task, state='done', status='Réussi')], approval=False)
            elif target == 'history':
                data.update(error='', conversations=[dict(id='c1', title='Une conversation au titre assez long', date='2026-12-25'), dict(id='c2', title='Autre', date='2026-12-24')])
            else:
                data.update(rows=rows)
            post(data)
            until(page, "!document.getElementById('page').innerText.includes('Chargement')")
            check(page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), f'{name} : {title} sans débordement')
            if target in ('agent', 'assistants', 'history'):
                page.screenshot(path=str(shots / f'{name}-{target}.png'))
            if target == 'agent':
                page.click('#page >> text=Nouvelle tâche…')
                check(sent()[-1] == {'type': 'newTask'}, f'{name} : nouvelle tâche')
            elif target == 'project':
                page.fill('#page .search', 'save')
                until(page, "window.sent.at(-1).type === 'search'")
                post(dict(type='search', query='save', rows=[dict(id='r9', label='src/app.py', icon='file')]))
                page.click('#results >> text=src/app.py')
                check(sent()[-1] == {'type': 'node', 'id': 'r9'}, f'{name} : recherche dans le projet')
            elif target == 'assistants':
                page.click('#page >> text=Expliquer')
                check(sent()[-1] == {'type': 'node', 'id': 'r1'}, f'{name} : assistant lancé')
                page.click('#page summary >> text=Git Assistant')
                page.click('#page >> text=Statut')
                check(sent()[-1] == {'type': 'node', 'id': 'r2'}, f'{name} : groupe déplié')
            elif target == 'history':
                page.fill('#page .search', 'autre')
                check(page.locator('#page .row').count() == 1, f'{name} : recherche dans l’historique')
                page.click('#page >> text=Renommer')
                check(sent()[-1] == {'type': 'rename', 'id': 'c2'}, f'{name} : renommer')
                page.click('#page >> text=Supprimer')
                check(sent()[-1] == {'type': 'delete', 'id': 'c2'}, f'{name} : supprimer')
                page.click('#page button.link')
                check(sent()[-1] == {'type': 'open', 'id': 'c2'}, f'{name} : reprendre')
            page.click('#back')
            check(page.is_visible('#log') and page.input_value('#input') == 'brouillon' and page.locator('#log .msg').count() == 30
                  and page.evaluate("document.getElementById('log').scrollTop") == 120, f'{name} : retour, conversation intacte ({title})')
        page.click('#menuButton'); page.keyboard.press('ArrowDown'); page.keyboard.press('Escape')
        check(page.is_hidden('#menu') and page.is_visible('#log'), f'{name} : Échap ferme le menu')
        page.click('#menuButton'); page.click('#log')
        check(page.is_hidden('#menu'), f'{name} : clic extérieur ferme le menu')
        post(dict(type='nav', page='settings')); post(dict(type='page', page='settings', rows=rows))
        page.wait_for_selector('#page .item')
        page.keyboard.press('Escape')
        check(page.is_visible('#log'), f'{name} : Échap revient au chat')
        check(page.evaluate('document.documentElement.scrollWidth <= window.innerWidth'), f'{name} : aucun défilement horizontal')
        check(not errors, f'{name} : aucune erreur console/CSP {errors}')
        page.close()
    browser.close()
print(f'{checks} vérifications réussies ; captures : {shots}')
