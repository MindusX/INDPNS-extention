/* Markdown : markdown-it (HTML désactivé) puis DOMPurify. Tout le reste passe par textContent. */
(function () {
    const vscode = acquireVsCodeApi();
    const $ = id => document.getElementById(id);
    const log = $('log');
    const open = new Set();
    let busy = false, activeOn = false, state = { attachments: [], activeFile: '' };

    const md = window.markdownit({ html: false, linkify: true, breaks: true });
    md.disable('image');

    const el = (tag, cls, text) => {
        const e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined) { e.textContent = text; }
        return e;
    };
    const send = message => vscode.postMessage(message);
    const button = (label, fn, cls) => {
        const b = el('button', cls || 'secondary', label);
        b.type = 'button';
        b.addEventListener('click', fn);
        return b;
    };

    function markdown(text) {
        const box = el('div', 'md');
        box.appendChild(window.DOMPurify.sanitize(md.render(String(text)), {
            RETURN_DOM_FRAGMENT: true, FORBID_TAGS: ['img', 'style', 'form', 'input', 'button'], FORBID_ATTR: ['style'],
        }));
        for (const code of box.querySelectorAll('pre > code')) {
            const source = code.textContent.replace(/\n$/, '');
            const lang = (/language-([\w+#-]+)/.exec(code.className) || [])[1];
            if (lang && window.hljs.getLanguage(lang)) { window.hljs.highlightElement(code); }
            const wrap = el('div', 'code');
            const bar = el('div', 'bar');
            bar.append(el('span', '', lang || 'code'),
                button('Copier', e => { send({ type: 'copy', text: source }); e.target.textContent = 'Copié'; }),
                button('Insérer', () => send({ type: 'insert', text: source })));
            code.parentElement.replaceWith(wrap);
            const pre = el('pre');
            pre.appendChild(code);
            wrap.append(bar, pre);
        }
        for (const table of box.querySelectorAll('table')) {
            const scroll = el('div', 'scroll');
            table.replaceWith(scroll);
            scroll.appendChild(table);
        }
        return box;
    }

    document.addEventListener('click', e => {
        const link = e.target.closest && e.target.closest('a[href]');
        if (link) { e.preventDefault(); send({ type: 'link', id: link.getAttribute('href') }); }
    });

    function details(key, label, content, startOpen) {
        const d = el('details');
        d.open = open.has(key) || (!!startOpen && !open.has('closed:' + key));
        d.addEventListener('toggle', () => { open.delete(d.open ? 'closed:' + key : key); open.add(d.open ? key : 'closed:' + key); });
        d.append(el('summary', '', label), content);
        return d;
    }

    function diffView(diff) {
        const box = el('div', 'diff');
        for (const line of diff.lines) {
            box.appendChild(el('div', line.t === '+' ? 'add' : line.t === '-' ? 'del' : 'ctx', (line.t === '@' ? '' : line.t + ' ') + line.s));
        }
        if (diff.truncated) { box.appendChild(el('div', 'ctx', '… aperçu tronqué : ouvrez le diff complet')); }
        return box;
    }

    function approvalCard(item) {
        const a = item.approval;
        const card = el('div', 'card approval ' + a.status);
        const head = el('div', 'head');
        head.append(el('strong', '', a.title));
        if (a.diff) { head.append(el('span', 'plus', '+' + a.diff.added), el('span', 'minus', '−' + a.diff.removed)); }
        card.appendChild(head);
        if (a.detail) { card.appendChild(el('pre', 'detail', a.detail)); }
        if (a.markdown) { card.appendChild(markdown(a.markdown)); }
        if (a.diff) { card.appendChild(diffView(a.diff)); }
        const row = el('div', 'actions');
        if (a.viewId) { row.appendChild(button('Voir le diff', () => send({ type: 'action', id: a.viewId }))); }
        if (a.status === 'pending') {
            row.append(button('Refuser', () => send({ type: 'approve', id: item.id, ok: false })),
                button(a.ok, () => send({ type: 'approve', id: item.id, ok: true }), 'primary'));
        } else { row.appendChild(el('span', 'result', a.status === 'approved' ? '✓ Approuvé' : '✕ Refusé')); }
        card.appendChild(row);
        return card;
    }

    function taskCard(item) {
        const t = item.task;
        if (!t) { return el('div', 'card', 'Tâche supprimée.'); }
        const card = el('div', 'card task ' + t.state);
        const head = el('div', 'head');
        head.append(el('span', 'badge', t.status), el('strong', '', 'Agent'), el('span', 'muted', t.steps + ' étape(s)'));
        card.append(head, el('div', 'goal', t.goal));
        if (t.plan) { card.appendChild(details(t.id + 'plan', 'Voir le plan', markdown(t.plan))); }
        if (t.log.length) {
            const list = el('ul', 'steps');
            t.log.forEach(l => list.appendChild(el('li', '', l)));
            card.appendChild(details(t.id + 'log', 'Progression (' + t.log.length + ')', list, t.state === 'running'));
        }
        if (t.files.length) {
            const list = el('ul', 'files');
            for (const f of t.files) {
                const li = el('li');
                li.append(button(f.path, () => send({ type: 'task', id: t.id, op: 'diff', path: f.path }), 'link'),
                    el('span', 'plus', '+' + f.added), el('span', 'minus', '−' + f.removed));
                list.appendChild(li);
            }
            card.appendChild(details(t.id + 'files', 'Voir les modifications (' + t.files.length + ')', list, t.state === 'done'));
        }
        if (t.commands.length) {
            const list = el('ul', 'steps');
            t.commands.forEach(c => list.appendChild(el('li', c.code === 0 ? 'ok' : 'ko', (c.code === 0 ? '✓ ' : '✕ ') + c.command + ' (code ' + (c.code === null ? 'interrompu' : c.code) + ')')));
            card.appendChild(details(t.id + 'cmd', 'Commandes exécutées (' + t.commands.length + ')', list, true));
        }
        const row = el('div', 'actions');
        const op = (label, name) => row.appendChild(button(label, () => send({ type: 'task', id: t.id, op: name })));
        if (t.state === 'running') { row.appendChild(button('Annuler', () => send({ type: 'stop' }))); }
        else {
            if (t.state !== 'done') { op('Reprendre', 'resume'); }
            op('Relancer', 'rerun');
            if (t.files.length) { op('Restaurer', 'undo'); }
        }
        card.appendChild(row);
        return card;
    }

    function build(item) {
        let node;
        if (item.kind === 'approval') { node = approvalCard(item); }
        else if (item.kind === 'task') { node = taskCard(item); }
        else if (item.kind === 'user') { node = el('div', 'msg user', item.text); }
        else if (item.kind === 'assistant') {
            node = el('div', 'msg assistant');
            node.append(el('div', 'who', 'Mindus Forge'), markdown(item.text));
        } else { node = el('div', 'msg ' + item.kind, item.text); }
        if (item.actions && item.actions.length) {
            const row = el('div', 'actions');
            item.actions.forEach(a => row.appendChild(button(a.label, () => send({ type: 'action', id: a.id }))));
            node.appendChild(row);
        }
        node.dataset.id = item.id;
        return node;
    }

    function welcome() {
        const box = el('div', 'welcome');
        box.append(el('h2', '', 'Que construisons-nous ?'), el('p', 'muted', 'Posez une question en mode Chat, ou passez en mode Agent pour modifier votre projet.'));
        for (const [text, mode] of [['Explique-moi l’architecture de ce projet', 'agent'], ['Trouve et corrige un bug', 'agent'], ['Comment écrire de bons tests unitaires ?', 'chat']]) {
            box.appendChild(button(text, () => { $('input').value = text; $('mode').value = mode; $('input').focus(); }));
        }
        return box;
    }

    function upsert(item) {
        const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
        const node = build(item);
        const old = [...log.children].find(c => c.dataset.id === item.id);
        if (old) { old.replaceWith(node); }
        else {
            log.querySelector('.welcome')?.remove();
            log.appendChild(node);
        }
        if (stick || (!old && item.kind !== 'task')) { log.scrollTop = log.scrollHeight; }
    }

    function chips() {
        const box = $('chips');
        box.replaceChildren();
        if (state.activeFile) {
            const b = button((activeOn ? '✓ ' : '+ ') + state.activeFile, () => { activeOn = !activeOn; chips(); }, 'chip' + (activeOn ? ' on' : ''));
            b.title = 'Joindre le fichier actif (ou la sélection)';
            b.setAttribute('aria-pressed', String(activeOn));
            box.appendChild(b);
        }
        for (const file of state.attachments) {
            const b = button(file + ' ✕', () => send({ type: 'detach', id: file }), 'chip on');
            b.title = 'Retirer';
            box.appendChild(b);
        }
        if ($('mode').value === 'agent' && (activeOn || state.attachments.length)) { box.appendChild(el('span', 'muted', 'En mode Agent, l’agent lit lui-même les fichiers.')); }
    }

    function models() {
        const select = $('model');
        select.replaceChildren(new Option('Auto (gratuit)', ''));
        for (const m of state.models) {
            const option = new Option(m.name + (m.available ? '' : ' (indisponible)'), m.id);
            option.disabled = !m.available;
            option.title = m.info;
            select.appendChild(option);
        }
        select.value = state.model;
        select.title = (state.models.find(m => m.id === state.model) || { info: 'Choix automatique d’un modèle gratuit' }).info;
    }

    function history(data) {
        const drawer = $('drawer');
        drawer.replaceChildren(el('h3', '', 'Conversations'));
        if (data.error) { drawer.appendChild(el('div', 'msg error', data.error)); }
        else if (!data.conversations.length) { drawer.appendChild(el('p', 'muted', 'Aucune conversation enregistrée.')); }
        for (const c of data.conversations) {
            const row = el('div', 'row');
            row.append(button(c.title, () => { drawer.hidden = true; send({ type: 'open', id: c.id }); }, 'link grow'), el('span', 'muted', c.date),
                button('Renommer', () => send({ type: 'rename', id: c.id })), button('Supprimer', () => send({ type: 'delete', id: c.id })));
            drawer.appendChild(row);
        }
        if (data.tasks.length) { drawer.appendChild(el('h3', '', 'Tâches de l’agent')); }
        for (const t of data.tasks) {
            const row = el('div', 'row');
            row.append(button(t.title, () => { drawer.hidden = true; send({ type: 'showTask', id: t.id }); }, 'link grow'), el('span', 'muted', t.status));
            drawer.appendChild(row);
        }
        drawer.hidden = false;
    }

    function submit() {
        const text = $('input').value.trim();
        if (!text || busy) { return; }
        busy = true;
        send({ type: 'send', text, agent: $('mode').value === 'agent', activeFile: activeOn });
        $('input').value = '';
        keep();
    }
    // Le brouillon survit au masquage de la vue.
    const keep = () => vscode.setState({ draft: $('input').value, mode: $('mode').value });
    const saved = vscode.getState();
    if (saved) { $('input').value = saved.draft || ''; $('mode').value = saved.mode || 'chat'; }
    $('input').addEventListener('input', keep);
    $('mode').addEventListener('change', keep);
    $('send').addEventListener('click', submit);
    $('input').addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submit(); }
    });
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') { return; }
        if (!$('drawer').hidden) { $('drawer').hidden = true; } else if (busy) { send({ type: 'stop' }); }
    });
    $('history').addEventListener('click', () => { if ($('drawer').hidden) { send({ type: 'history' }); } else { $('drawer').hidden = true; } });
    for (const id of ['stop', 'new', 'connect', 'attach']) { $(id).addEventListener('click', () => send({ type: id })); }
    $('model').addEventListener('change', () => send({ type: 'model', id: $('model').value }));
    $('mode').addEventListener('change', chips);

    window.addEventListener('message', ({ data }) => {
        if (data.type === 'reset') {
            log.replaceChildren();
            $('drawer').hidden = true;
            if (!data.items.length) { log.appendChild(welcome()); }
            data.items.forEach(upsert);
        } else if (data.type === 'item') { upsert(data.item); }
        else if (data.type === 'history') { history(data); }
        else if (data.type === 'mode') { $('mode').value = data.mode; chips(); $('input').focus(); }
        else if (data.type === 'state') {
            state = data;
            busy = data.busy;
            $('busy').hidden = !busy;
            $('busyLabel').textContent = data.label || 'Mindus travaille…';
            $('stop').hidden = !busy;
            $('send').hidden = busy;
            $('connect').hidden = data.connected;
            $('title').textContent = data.title;
            models();
            chips();
        }
    });
    send({ type: 'ready' });
})();
