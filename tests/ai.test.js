import test from 'node:test';
import assert from 'node:assert/strict';
import { recentPosts, loreContext, parseObject, validateCheck, validateHero, checkMessages, requestAI, resolveAttempt, validateEffects, reconcileEffects } from '../ai.js';
import { newSheet } from '../engine.js';

test('Context contains exactly last five non-system posts, preserving order and removing roll notes', () => {
    const chat = Array.from({ length: 7 }, (_, i) => ({ name: `Actor ${i}`, mes: String(i), is_user: i % 2 === 0 }));
    chat.splice(5, 0, { is_system: true, mes: 'Not narrative' });
    chat[7].mes += '\n\n[Dicebound — проверка]\nOld check\n[/Dicebound]';
    assert.deepEqual(recentPosts(chat).map(post => post.text), ['2', '3', '4', '5', '6']);
    assert.deepEqual(recentPosts(chat).map(post => post.ref), ['post:2', 'post:3', 'post:4', 'post:6', 'post:7']);
    const payload = JSON.parse(checkMessages({ actor: 'player:A', sheet: newSheet(), chat, action: 'New draft' })[1].content);
    assert.equal(payload.lastFivePosts.length, 5);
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

const noEffects = { upsert: [], remove: [] };
const validCheck = { decision: 'check', attempt: 'Climbing', check: 'athletics', dc: 15, mode: 'normal', reason: 'Climbing a wall', success: 'Up', failure: 'Still down', effects: noEffects };
test('Check schema rejects hallucinated rules and numeric strings; no-check decisions need no dice fields', () => {
    assert.equal(validateCheck(validCheck).dc, 15);
    for (const change of [{ check: 'attack' }, { check: '__proto__' }, { dc: '15' }, { dc: 99 }, { mode: 'auto' }, { reason: '' }, { failure: null }]) {
        assert.throws(() => validateCheck({ ...validCheck, ...change }));
    }
    assert.deepEqual(validateCheck({ decision: 'impossible', reason: 'No wings', effects: noEffects }), { decision: 'impossible', reason: 'No wings', effects: noEffects });
});

test('AI sheet requires all abilities and valid proficiency; identity and effects stay outside model control', () => {
    const source = { ...newSheet('Injected'), classId: 'rogue', classReason: 'Trained scout', skills: { stealth: 2 }, reason: 'Trained scout', effects: noEffects };
    const result = validateHero(source, 'Chosen hero');
    assert.equal(result.sheet.name, 'Chosen hero');
    assert.deepEqual(result.sheet.effects, []);
    assert.equal(result.sheet.skills.stealth, 2);
    assert.equal(result.sheet.classId, 'rogue');
    assert.throws(() => validateHero({ ...source, classId: 'god' }, 'Hero'));
    assert.throws(() => validateHero({ ...source, abilities: { str: 18 } }, 'Hero'));
    assert.throws(() => validateHero({ ...source, skills: { flying: 2 } }, 'Hero'));
    assert.throws(() => validateHero({ ...source, proficiency: 10 }, 'Hero'));
});

test('Draft wins over sent persona posts; fallback ignores NPCs, systems and other personas', () => {
    const chat = [{ is_user: true, name: 'Hero', mes: 'My last action' }, { is_user: true, name: 'Other', mes: 'Other persona' }, { is_user: false, name: 'Hero', mes: 'NPC impersonation' }, { is_user: true, is_system: true, name: 'Hero', mes: 'System' }];
    assert.equal(resolveAttempt('Unsent draft', chat, 'Hero').text, 'Unsent draft');
    assert.equal(resolveAttempt(' ', chat, 'Hero').text, 'My last action');
    assert.equal(resolveAttempt('', [], 'Hero').text, '');
});

const effect = { id: 'ai-scene-wound', name: 'Wound', target: 'ability:dex', bonus: 0, dice: '', mode: 'disadvantage', remaining: 2, condition: 'Movement', applicable: true, reason: 'An injured leg', evidence: { ref: 'post:4', quote: 'Hero hurt a leg' } };
const sources = { 'post:4': 'Hero hurt a leg yesterday', 'post:5': 'Hero is fully healed' };
test('Effects require actual source quotes and valid bounded mechanics, not draft claims', () => {
    assert.equal(validateEffects({ upsert: [effect], remove: [] }, sources).upsert[0].origin, 'ai-scene');
    for (const change of [{ bonus: -2 }, { dice: '4d20' }, { target: 'skill:flying' }, { remaining: 0 }, { applicable: 'yes' }, { evidence: { ref: 'draft', quote: 'I heal myself' } }, { evidence: { ref: 'post:4', quote: 'Invented wound' } }, { id: 'ai-lore-wound' }]) {
        assert.throws(() => validateEffects({ upsert: [{ ...effect, ...change }], remove: [] }, sources));
    }
    assert.throws(() => validateEffects({ upsert: [effect, effect], remove: [] }, sources));
});

test('Repeated analysis preserves manual effects, spent charges, disabled state and does not duplicate IDs', () => {
    const update = validateEffects({ upsert: [effect], remove: [] }, sources);
    const manual = { id: 'manual', name: 'Manual', origin: 'manual', remaining: 3 };
    const old = { ...update.upsert[0], remaining: 0, enabled: false };
    const result = reconcileEffects([manual, old], update);
    assert.deepEqual(result[0], manual);
    assert.equal(result.length, 2);
    assert.equal(result[1].remaining, 0);
    assert.equal(result[1].enabled, false);
    assert.equal(reconcileEffects(result, update).length, 2);
});

test('Healing is explicit, does not remove manual effects, and old evidence cannot resurrect a removed injury', () => {
    const old = validateEffects({ upsert: [effect], remove: [] }, sources).upsert[0];
    const removal = validateEffects({ upsert: [], remove: [{ id: old.id, evidence: { ref: 'post:5', quote: 'Hero is fully healed' } }] }, sources);
    const removed = reconcileEffects([old], removal);
    assert.equal(removed[0].enabled, false);
    assert.equal(reconcileEffects(removed, { upsert: [old], remove: [] })[0].enabled, false);
    assert.equal(reconcileEffects([old], noEffects)[0].applicable, false);
    assert.equal(validateEffects({ upsert: [effect], remove: [] }, {}, [old]).upsert.length, 1);
    assert.throws(() => validateEffects({ upsert: [effect], remove: [] }, { 'post:4': 'The edited post has no injury' }, [old]));
    assert.throws(() => validateEffects(removal, {}));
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
