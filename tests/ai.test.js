import test from 'node:test';
import assert from 'node:assert/strict';
import { recentPosts, loreContext, parseObject, validateCheck, validateHero, checkMessages, requestAI } from '../ai.js';
import { newSheet } from '../engine.js';

test('Context contains exactly last four non-system posts, preserving order and removing roll notes', () => {
    const chat = Array.from({ length: 7 }, (_, i) => ({ name: `Actor ${i}`, mes: String(i), is_user: i % 2 === 0 }));
    chat.splice(5, 0, { is_system: true, mes: 'Not narrative' });
    chat[7].mes += '\n\n[Dicebound — проверка]\nOld check\n[/Dicebound]';
    assert.deepEqual(recentPosts(chat).map(post => post.text), ['3', '4', '5', '6']);
    const payload = JSON.parse(checkMessages({ actor: 'player:A', sheet: newSheet(), chat, action: 'New draft' })[1].content);
    assert.equal(payload.lastFourPosts.length, 4);
    assert.equal(payload.action, 'New draft');
});

test('Lore includes enabled entries without activation scan; missing and oversized books fail explicitly', () => {
    const entries = { a: { comment: 'Hero', content: 'Facts' }, b: { disable: true, content: 'Hidden' } };
    assert.match(loreContext({ entries }), /Facts/);
    assert.doesNotMatch(loreContext({ entries }), /Hidden/);
    assert.throws(() => loreContext({ entries }, 3));
    assert.throws(() => loreContext(null));
    assert.throws(() => loreContext({ entries: {} }));
});

test('Only complete structured model output is accepted', () => {
    assert.deepEqual(parseObject('```json\n{"decision":"unnecessary"}\n```'), { decision: 'unnecessary' });
    assert.deepEqual(parseObject('<think>Reasoning</think>{"ok":true}'), { ok: true });
    for (const text of ['', 'Here is your JSON: {}', '[1]', '{"cut":', '<think>unfinished {}']) assert.throws(() => parseObject(text));
});

const validCheck = { decision: 'check', check: 'athletics', dc: 15, mode: 'normal', reason: 'Climbing a wall', success: 'Up', failure: 'Still down' };
test('Check schema rejects hallucinated rules and numeric strings; no-check decisions need no dice fields', () => {
    assert.equal(validateCheck(validCheck).dc, 15);
    for (const change of [{ check: 'attack' }, { check: '__proto__' }, { dc: '15' }, { dc: 99 }, { mode: 'auto' }, { reason: '' }, { failure: null }]) {
        assert.throws(() => validateCheck({ ...validCheck, ...change }));
    }
    assert.deepEqual(validateCheck({ decision: 'impossible', reason: 'No wings' }), { decision: 'impossible', reason: 'No wings' });
});

test('AI sheet requires all abilities and valid proficiency; identity and effects stay outside model control', () => {
    const source = { ...newSheet('Injected'), skills: { stealth: 2 }, reason: 'Trained scout', effects: [{ bonus: 20 }] };
    const result = validateHero(source, 'Chosen hero');
    assert.equal(result.sheet.name, 'Chosen hero');
    assert.deepEqual(result.sheet.effects, []);
    assert.equal(result.sheet.skills.stealth, 2);
    assert.throws(() => validateHero({ ...source, abilities: { str: 18 } }, 'Hero'));
    assert.throws(() => validateHero({ ...source, skills: { flying: 2 } }, 'Hero'));
    assert.throws(() => validateHero({ ...source, proficiency: 10 }, 'Hero'));
});

test('Profile transport preserves selected profile, disables streaming, neutralizes macros and checks cancellation', async () => {
    let call;
    const ctx = { ConnectionManagerRequestService: {
        getSupportedProfiles: () => [{ id: 'other-profile' }],
        async sendRequest(...args) { call = args; return { content: '{"ok":true}' }; },
    } };
    const controller = new AbortController();
    assert.deepEqual(await requestAI(ctx, { profileId: 'other-profile' }, [{ role: 'user', content: '{{setvar::x::1}}' }], controller.signal), { ok: true });
    assert.equal(call[0], 'other-profile');
    assert.equal(call[3].stream, false);
    assert.equal(call[3].signal, controller.signal);
    assert.ok(!call[1][0].content.includes('{{'));
    await assert.rejects(requestAI(ctx, { profileId: 'deleted' }, [], controller.signal));
    controller.abort();
    await assert.rejects(requestAI(ctx, { profileId: 'other-profile' }, [], controller.signal));
});
