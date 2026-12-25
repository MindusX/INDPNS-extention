'use strict';
// Lancé par contract_backend.py : le client compilé parle au code Flask réel du backend.
const assert = require('node:assert');
const { MindusClient } = require('../out/api/mindusClient');
const [url, key] = process.argv.slice(2);
(async () => {
    const c = new MindusClient(() => url, async () => key);
    assert.ok((await c.status()).status);
    assert.strictEqual((await c.me()).name, 'Ana');
    assert.strictEqual((await c.credits()).forge_credits, 5);
    const { models, default_id } = await c.models();
    assert.ok(models.length > 0 && default_id && models[0].api_limits.max_input_tokens > 0);
    const free = models.find(m => m.is_free && m.is_available);
    const reply = await c.chat([{ role: 'user', content: 'salut' }], { model: free.id, system: 's', max_tokens: 200, temperature: 0.2 });
    assert.strictEqual(reply.content, 'réponse simulée'); assert.strictEqual(reply.billing.credits_charged, 0);
    const s = await c.createSession();
    await c.sendInSession(s.session_uuid, 'question', { model: free.id });
    assert.strictEqual((await c.getSession(s.session_uuid)).messages.length, 2);
    await c.renameSession(s.session_uuid, 'Titre');
    assert.strictEqual((await c.listSessions()).sessions[0].title, 'Titre');
    await c.deleteSession(s.session_uuid);
    assert.strictEqual((await c.listSessions()).sessions.length, 0);
    assert.ok((await c.serverPaths()).includes('/research/search'));
    assert.strictEqual((await c.research('flask')).results[0].url, 'https://example.com');
    await assert.rejects(c.research('a'), e => e.status === 400);
    await assert.rejects(c.chat([{ role: 'user', content: 'x'.repeat(90000) }], { model: free.id }), e => e.code === 'INPUT_TOO_LARGE');
    await assert.rejects(new MindusClient(() => url, async () => 'mf_mauvaise').me(), e => e.code === 'INVALID_API_KEY');
    console.log('CONTRAT OK');
})().catch(e => { console.error(e); process.exit(1); });
