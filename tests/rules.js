import {
    newSheet, normalizeSheet, rollCheck, consumeEffects, modifier, parseDice,
    attachResult, stripResultNote, suggestCheck, rollDie,
} from '../engine.js';

// Runs unchanged in Node and a browser; deterministic dice verify boundary rules.
export function runRulesTests() {
    const results = [];
    function test(name, callback) {
        try { callback(); results.push({ name, ok: true }); }
        catch (error) { results.push({ name, ok: false, error: error.message }); }
    }
    function equal(actual, expected) {
        if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error(`${JSON.stringify(actual)} !== ${JSON.stringify(expected)}`);
    }
    function throws(callback) {
        let thrown = false;
        try { callback(); } catch { thrown = true; }
        if (!thrown) throw new Error('Expected validation error');
    }
    function dice(...values) {
        return sides => {
            const next = values.shift();
            if (next == null || next > sides || next < 1) throw new Error('Unexpected die call');
            return next;
        };
    }
    const roll = (sheet, config, values) => rollCheck({ sheet, check: 'persuasion', ...config }, dice(...values));
    const effect = (overrides = {}) => ({ name: 'Test effect', target: 'all', bonus: 0, dice: '', mode: 'normal', remaining: null, enabled: true, ...overrides });

    test('Ability modifiers round down, including negative values', () => {
        equal([modifier(1), modifier(9), modifier(10), modifier(15), modifier(30)], [-5, -1, 0, 2, 10]);
    });
    test('Meeting DC succeeds; skill proficiency is added once', () => {
        const result = roll(newSheet('Bard', 'bard'), { dc: 15 }, [10]);
        equal([result.total, result.success], [15, true]);
    });
    test('Expertise doubles proficiency, raw ability checks do not add it', () => {
        const sheet = newSheet('Bard', 'bard'); sheet.skills.persuasion = 2;
        equal(roll(sheet, {}, [10]).total, 17);
        equal(roll(sheet, { check: 'cha' }, [10]).total, 13);
    });
    test('Advantage chooses high die, disadvantage chooses low die', () => {
        const sheet = newSheet();
        equal(roll(sheet, { mode: 'advantage' }, [2, 19]).natural, 19);
        equal(roll(sheet, { mode: 'disadvantage' }, [2, 19]).natural, 2);
    });
    test('Any advantage and disadvantage cancel regardless of source count', () => {
        const sheet = newSheet();
        sheet.effects = [effect({ mode: 'advantage' }), effect({ mode: 'advantage' }), effect({ mode: 'disadvantage' })];
        const result = roll(sheet, {}, [8]);
        equal([result.mode, result.d20], ['normal', [8]]);
    });
    test('Natural 20/1 override totals only with BG3 criticals enabled', () => {
        const sheet = newSheet();
        equal(roll(sheet, { dc: 40 }, [20]).success, true);
        equal(roll(sheet, { dc: 1, situational: 20 }, [1]).success, false);
        equal(roll(sheet, { dc: 40, criticals: false }, [20]).success, false);
        equal(roll(sheet, { dc: 1, criticals: false }, [1]).success, true);
    });
    test('Critical outcome uses selected d20, not a discarded 1 or 20', () => {
        equal(roll(newSheet(), { mode: 'advantage' }, [1, 12]).critical, null);
        equal(roll(newSheet(), { mode: 'disadvantage' }, [20, 12]).critical, null);
    });
    test('Only matching, enabled, non-expired effects apply', () => {
        const sheet = newSheet();
        sheet.effects = [
            effect({ target: 'ability:cha', bonus: 2 }),
            effect({ target: 'skill:persuasion', bonus: 3 }),
            effect({ target: 'ability:str', bonus: 10 }),
            effect({ enabled: false, bonus: 10 }),
            effect({ remaining: 0, bonus: 10 }),
        ];
        const result = roll(sheet, {}, [10]);
        equal([result.total, result.effects.length], [15, 2]);
    });
    test('Bonus dice and penalty dice have independent rolls and signed totals', () => {
        const sheet = newSheet();
        sheet.effects = [effect({ dice: '1d4', bonus: 2 }), effect({ dice: '-2d6', bonus: -1 })];
        equal(roll(sheet, {}, [10, 4, 3, 5]).total, 7);
    });
    test('Rolling does not mutate sheet; consuming affects only matching charges', () => {
        const sheet = newSheet();
        sheet.effects = [effect({ remaining: 1 }), effect({ remaining: 2, target: 'ability:str' }), effect(), effect({ remaining: 1, enabled: false })];
        const original = JSON.stringify(sheet);
        const result = roll(sheet, {}, [10]);
        equal(JSON.stringify(sheet), original);
        consumeEffects(sheet, result);
        equal(sheet.effects.map(item => item.remaining), [0, 2, null, 1]);
        equal(roll(sheet, {}, [10]).effects.length, 1);
    });
    test('Dice parser rejects arbitrary expressions, excessive counts and invalid sides', () => {
        for (const text of ['0d6', '5d6', '1d100', '1d4+2', 'alert(1)', 'NaN']) throws(() => parseDice(text));
        equal(parseDice('-4d20'), { sign: -1, count: 4, sides: 20 });
    });
    test('Imported sheets are bounded and invalid dice are rejected', () => {
        const sheet = normalizeSheet({ abilities: { str: 999, dex: -50, int: 'bad' }, proficiency: -10, skills: { stealth: 90 } });
        equal([sheet.abilities.str, sheet.abilities.dex, sheet.abilities.int, sheet.proficiency, sheet.skills.stealth], [30, 1, 10, 0, 2]);
        throws(() => normalizeSheet({ effects: [effect({ dice: '999d20' })] }));
    });
    test('Attaching twice replaces only the trailing result and preserves the post', () => {
        const result = roll(newSheet(), { action: 'Убеждаю стражника' }, [10]);
        const post = 'Я делаю шаг.\n\n«Пропусти меня».';
        const once = attachResult(post, result);
        const twice = attachResult(once, { ...result, total: 16 });
        equal(stripResultNote(twice), post);
        equal(twice.split('[Dicebound — проверка]').length - 1, 1);
        equal(twice.includes('= 16'), true);
    });
    test('Unknown checks are rejected, suggestions may return no match', () => {
        throws(() => roll(newSheet(), { check: '__proto__' }, [10]));
        equal(suggestCheck('Пытаюсь убедить стражника'), 'persuasion');
        equal(suggestCheck('Крадусь мимо двери'), 'stealth');
        equal(suggestCheck('Сегодня солнечный день'), null);
    });
    test('Result note carries only the consequence matching the local dice outcome', () => {
        const result = roll(newSheet(), { dc: 15 }, [8]);
        result.adjudication = { reason: 'Guard resists', success: 'Entry granted', failure: 'Entry refused' };
        const note = attachResult('Attempt', result);
        equal(note.includes('Guard resists'), true);
        equal(note.includes('Entry refused'), true);
        equal(note.includes('Entry granted'), false);
    });
    test('Conditional AI modifiers apply only to the analyzed attempt and do not spend unrelated charges', () => {
        const sheet = newSheet();
        sheet.effects = [effect({ origin: 'ai-scene', applicable: false, bonus: -3, remaining: 1 }), effect({ origin: 'ai-lore', applicable: true, bonus: 2, remaining: 1 })];
        const result = roll(sheet, {}, [10]);
        equal(result.total, 12);
        consumeEffects(sheet, result);
        equal(sheet.effects.map(item => item.remaining), [1, 0]);
        const imported = normalizeSheet({ ...sheet, classId: 'ranger', classReason: 'Wilderness scout' });
        equal([imported.classId, imported.classReason], ['ranger', 'Wilderness scout']);
    });
    test('Production crypto dice stay in range', () => {
        for (let i = 0; i < 500; i++) {
            const value = rollDie(20);
            if (!Number.isInteger(value) || value < 1 || value > 20) throw new Error('Out-of-range d20');
        }
        throws(() => rollDie(0));
    });
    return results;
}
