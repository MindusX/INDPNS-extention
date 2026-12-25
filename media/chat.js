/* Rendu sans innerHTML : tout texte du serveur passe par textContent. */
(function () {
    const vscode = acquireVsCodeApi();
    const $ = id => document.getElementById(id);
    const log = $('log');
    let busy = false;

    const el = (tag, cls, text) => {
        const e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined) { e.textContent = text; }
        return e;
    };
    const button = (label, fn) => { const b = el('button', 'small', label); b.addEventListener('click', fn); return b; };

    function add(cls, content) {
        const box = el('div', 'msg ' + cls);
        const parts = content.split(/^```[^\n]*$/m);
        parts.forEach((part, i) => {
            const text = part.replace(/^\n+|\n+$/g, '');
            if (!text) { return; }
            if (i % 2 === 0) { box.appendChild(el('div', 'text', text)); return; }
            const block = el('div', 'code');
            const bar = el('div', 'bar');
            bar.append(button('Copier', () => vscode.postMessage({ type: 'copy', text })),
                button('Insérer', () => vscode.postMessage({ type: 'insert', text })));
            block.append(bar, el('pre', '', text));
            box.appendChild(block);
        });
        log.appendChild(box);
        log.scrollTop = log.scrollHeight;
    }

    function send() {
        const text = $('input').value.trim();
        if (!text || busy) { return; }
        vscode.postMessage({ type: 'send', text, agent: $('agent').checked, attach: $('attach').checked });
        $('input').value = '';
    }
    $('send').addEventListener('click', send);
    $('input').addEventListener('keydown', e => {
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    });
    for (const id of ['stop', 'new', 'model', 'connect']) {
        $(id).addEventListener('click', () => vscode.postMessage({ type: id }));
    }

    window.addEventListener('message', ({ data }) => {
        if (data.type === 'history') {
            log.replaceChildren();
            if (!data.messages.length) { add('assistant', 'Bonjour ! Posez une question, ou cochez « Agent » pour modifier votre projet.'); }
            data.messages.forEach(m => add(m.role === 'user' ? 'user' : 'assistant', m.content));
        } else if (data.type === 'message') { add(data.role === 'user' ? 'user' : 'assistant', data.content); }
        else if (data.type === 'event') { add('event', data.text); }
        else if (data.type === 'error') { add('error', data.text); }
        else if (data.type === 'state') {
            busy = data.busy;
            $('busy').hidden = !busy;
            $('stop').hidden = !busy;
            $('send').disabled = busy;
            $('connect').hidden = data.connected;
            $('title').textContent = data.title;
            $('model').textContent = data.model;
        }
    });
    vscode.postMessage({ type: 'ready' });
})();
