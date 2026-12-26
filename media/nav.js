/* Menu unique et espaces secondaires. La conversation reste dans la page : elle est seulement masquée. */
(function () {
    const { el, button, send, taskCard } = window.mindus;
    const $ = id => document.getElementById(id);
    const ICONS = {
        agent: 'M5 6h6a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM8 6V3M6 9v1M10 9v1',
        project: 'M2 4h4l1.500 1.500H14V13H2z',
        assistants: 'M8 2l1.500 4.500L14 8l-4.500 1.500L8 14l-1.500-4.500L2 8l4.500-1.500z',
        history: 'M8 2a6 6 0 1 1-5.600 3.900M2 2v4h4M8 5v3.500l2.500 1.500',
        account: 'M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2.500 14a5.500 4.500 0 0 1 11 0',
        settings: 'M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 1.500v2M8 12.500v2M1.500 8h2M12.500 8h2M3.400 3.400l1.400 1.400M11.200 11.200l1.400 1.400M12.600 3.400l-1.400 1.400M4.800 11.200l-1.400 1.400',
        folder: 'M2 4h4l1.500 1.500H14V13H2z', file: 'M4 2h5l3 3v9H4zM9 2v3h3',
    };
    const TITLES = { agent: 'AI Agent', project: 'Project Explorer', assistants: 'Assistants', history: 'Conversation History', account: 'Account & Usage', settings: 'Settings' };
    const menu = $('menu'), view = $('page'), menuButton = $('menuButton');
    const opened = new Map();          // état des dossiers et groupes, conservé entre deux visites
    const scroll = {};                 // position de défilement par espace
    let page = 'chat', chatScroll = 0, query = '', filter = '';

    const icon = name => {
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 16 16');
        svg.setAttribute('aria-hidden', 'true');
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', ICONS[name]);
        svg.appendChild(path);
        return svg;
    };

    // ---- Menu ----
    for (const [name, label] of Object.entries(TITLES)) {
        const b = button('', () => { closeMenu(); go(name); }, 'entry');
        b.setAttribute('role', 'menuitem');
        b.dataset.page = name;
        b.append(icon(name), el('span', '', label));
        menu.appendChild(b);
    }
    function openMenu() {
        menu.hidden = false;
        menuButton.setAttribute('aria-expanded', 'true');
        for (const b of menu.children) { b.classList.toggle('current', b.dataset.page === page); }
        (menu.querySelector('.current') || menu.firstChild).focus();
    }
    function closeMenu() { menu.hidden = true; menuButton.setAttribute('aria-expanded', 'false'); }
    menuButton.addEventListener('click', () => (menu.hidden ? openMenu() : closeMenu()));
    document.addEventListener('click', e => { if (!menu.hidden && !menu.contains(e.target) && !menuButton.contains(e.target)) { closeMenu(); } });
    menu.addEventListener('keydown', e => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') { return; }
        e.preventDefault();
        const items = [...menu.children], i = items.indexOf(document.activeElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    });
    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') { return; }
        if (!menu.hidden) { e.preventDefault(); closeMenu(); menuButton.focus(); }
        else if (page !== 'chat') { e.preventDefault(); go('chat'); }
    }, true);

    // ---- Navigation ----
    function go(name) { show(name); send({ type: 'nav', page: name }); }

    function show(name) {
        closeMenu();
        if (name === page) { return; }
        const log = $('log');
        if (page === 'chat') { chatScroll = log.scrollTop; } else { scroll[page] = view.scrollTop; }
        page = name;
        const chat = name === 'chat';
        view.hidden = chat;
        log.hidden = !chat;
        document.querySelector('footer').hidden = !chat;
        document.body.classList.toggle('secondary', !chat);
        $('back').hidden = chat;
        $('logo').hidden = !chat;
        $('title').hidden = !chat;
        $('pageTitle').textContent = chat ? 'Mindus Chat' : TITLES[name];
        if (chat) { log.scrollTop = chatScroll; return; }
        view.replaceChildren(el('p', 'muted', 'Chargement…'));
        view.dataset.page = '';
    }
    $('back').addEventListener('click', () => go('chat'));
    $('history').addEventListener('click', () => go(page === 'history' ? 'chat' : 'history'));

    // ---- Contenu ----
    function rows(list, prefix) {
        const box = el('div', 'tree');
        for (const r of list) {
            const key = prefix + '/' + r.label;
            const line = el(r.id && !r.children ? 'button' : r.children ? 'summary' : 'div', 'item');
            if (line.tagName === 'BUTTON') { line.type = 'button'; line.addEventListener('click', () => send({ type: 'node', id: r.id })); }
            if (r.tooltip) { line.title = r.tooltip; }
            if (r.icon === 'folder' || r.icon === 'file') { line.appendChild(icon(r.icon)); }
            line.appendChild(el('span', 'name', r.label));
            if (r.description) { line.appendChild(el('span', 'muted', r.description)); }
            if (!r.children) { box.appendChild(line); continue; }
            const d = el('details');
            const fill = () => { if (d.childElementCount === 1) { d.appendChild(rows(r.children, key)); } };
            d.appendChild(line);
            d.open = opened.has(key) ? opened.get(key) : !!r.open;
            if (d.open) { fill(); }
            d.addEventListener('toggle', () => { opened.set(key, d.open); if (d.open) { fill(); } });
            box.appendChild(d);
        }
        return box;
    }

    function searchField(label, value, onInput) {
        const input = el('input', 'search');
        input.type = 'search';
        input.placeholder = label;
        input.setAttribute('aria-label', label);
        input.value = value;
        input.addEventListener('input', () => onInput(input.value));
        return input;
    }

    function projectPage(data) {
        const results = el('div'), tree = rows(data.rows, 'project');
        let timer;
        const run = value => {
            query = value;
            tree.hidden = !!value.trim();
            results.hidden = !value.trim();
            clearTimeout(timer);
            if (value.trim()) { timer = setTimeout(() => send({ type: 'search', text: value }), 200); }
        };
        results.id = 'results';
        view.append(searchField('Fichier, fonction, classe…', query, run), results, tree);
        run(query);
    }

    function historyPage(data) {
        const list = el('div');
        const draw = () => {
            list.replaceChildren();
            const found = data.conversations.filter(c => c.title.toLocaleLowerCase().includes(filter.toLocaleLowerCase()));
            if (!found.length && !data.error) { list.appendChild(el('p', 'muted', filter ? 'Aucun titre ne correspond.' : 'Aucune conversation enregistrée.')); }
            for (const c of found) {
                const row = el('div', 'row');
                row.append(button(c.title, () => send({ type: 'open', id: c.id }), 'link grow'), el('span', 'muted', c.date),
                    button('Renommer', () => send({ type: 'rename', id: c.id })), button('Supprimer', () => send({ type: 'delete', id: c.id })));
                list.appendChild(row);
            }
        };
        view.append(searchField('Rechercher un titre…', filter, v => { filter = v; draw(); }), list);
        draw();
    }

    function agentPage(data) {
        view.appendChild(button('Nouvelle tâche…', () => send({ type: 'newTask' }), 'primary wide'));
        if (data.approval) { view.appendChild(button('Une approbation vous attend dans le chat', () => go('chat'), 'wide')); }
        if (!data.tasks.length) { view.appendChild(el('p', 'muted', 'Aucune tâche pour le moment.')); }
        for (const task of data.tasks) { view.appendChild(taskCard({ task })); }
    }

    function render(data) {
        if (data.page !== page) { return; }
        const same = view.dataset.page === page;
        const top = same ? view.scrollTop : scroll[page] || 0;
        const typing = same && document.activeElement && document.activeElement.classList.contains('search');
        view.replaceChildren();
        view.dataset.page = page;
        if (data.error) { view.appendChild(el('div', 'msg error', data.error)); }
        if (page === 'history') { historyPage(data); }
        else if (page === 'agent') { if (data.tasks) { agentPage(data); } }
        else if (data.rows) { if (page === 'project') { projectPage(data); } else { view.appendChild(rows(data.rows, page)); } }
        view.scrollTop = top;
        if (typing) { view.querySelector('.search').focus(); }
    }

    window.addEventListener('message', ({ data }) => {
        if (data.type === 'nav') { show(data.page); }
        else if (data.type === 'page') { render(data); }
        else if (data.type === 'search' && page === 'project' && data.query === query) {
            const box = $('results');
            if (box) { box.replaceChildren(data.rows.length ? rows(data.rows, 'search') : el('p', 'muted', 'Aucun résultat.')); }
        }
    });
})();
