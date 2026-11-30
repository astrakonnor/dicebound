// Run only in demo.html: await (await import('./tests/ui.js')).runUITests()
// Uses mock responses, never a real API. Restores demo data after checking.
export async function runUITests() {
    const ctx = globalThis.SillyTavern.getContext();
    if (ctx.ConnectionManagerRequestService.getSupportedProfiles()[0]?.id !== 'demo') throw new Error('Only run in Dicebound demo');
    const original = structuredClone({ settings: ctx.extensionSettings, metadata: ctx.chatMetadata, chat: ctx.chat, chatId: ctx.chatId });
    const service = ctx.ConnectionManagerRequestService;
    const originalRequest = service.sendRequest;
    const input = document.querySelector('#send_textarea');
    const originalDraft = input.value;
    const results = [];
    const query = selector => document.querySelector(selector);
    const click = selector => { const el = query(selector); if (!el || el.disabled) throw new Error(`Unavailable: ${selector}`); el.click(); };
    const change = (selector, value) => {
        const el = query(selector);
        if (el.type === 'checkbox') el.checked = value; else el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const assert = (value, message) => { if (!value) throw new Error(message); };
    const waitFor = async predicate => {
        const start = Date.now();
        while (!predicate()) {
            if (Date.now() - start > 5000) throw new Error('UI wait timed out');
            await new Promise(resolve => setTimeout(resolve, 20));
        }
    };
    const idle = () => waitFor(() => !query('[data-do="cancel"]') && !query('[data-do="roll"]')?.disabled);
    const record = (name, condition) => { assert(condition, name); results.push({ name, ok: true }); };
    let calls = [];
    try {
        query('#dicebound-dialog')?.close();
        await new Promise(resolve => setTimeout(resolve, 30));
        ctx.extensionSettings.dicebound.ai = { profileId: '', auto: true, timeout: 120 };
        ctx.extensionSettings.dicebound.animation = true;
        ctx.chatMetadata = {};
        click('[data-open="settings"]');
        change('[data-field="actor"]', 'player:Элира');
        change('[data-config="profileId"]', 'demo');
        change('[data-config="lorebook"]', 'Элира — биография');
        service.sendRequest = async (...args) => { calls.push(args); return originalRequest(...args); };
        const effectsBefore = JSON.stringify(ctx.extensionSettings.dicebound.sheets['player:Элира'].effects);
        click('[data-do="analyze-hero"]');
        assert(query('[data-do="cancel"]'), 'Busy feedback missing');
        await idle();
        record('Lore analysis fills hero and preserves effects', ctx.extensionSettings.dicebound.sheets['player:Элира'].abilities.cha === 16 && JSON.stringify(ctx.extensionSettings.dicebound.sheets['player:Элира'].effects) === effectsBefore);
        record('Selected profile and lore content reach the request', calls[0][0] === 'demo' && JSON.parse(calls[0][1][1].content).lore.includes('Элира'));
        click('[data-tab="roll"]');
        change('[data-field="action"]', 'Убеждаю стражника пропустить меня');
        click('[data-do="analyze-check"]');
        await idle();
        record('AI check fills skill, DC and explanation', query('[data-field="check"]').value === 'persuasion' && query('[data-field="dc"]').value === '15' && query('.db-ai-note').textContent.includes('стражник'));
        record('Analysis sends four posts plus separate attempt', JSON.parse(calls.at(-1)[1][1].content).lastFourPosts.length === 4);
        const count = calls.length;
        click('[data-do="roll"]');
        await waitFor(() => query('.db-dice-flight') || query('[data-do="attach"]'));
        const moving = Boolean(query('.db-dice-flight'));
        if (moving) assert(!query('[data-do="attach"]'), 'Result exposed before reveal');
        await waitFor(() => query('[data-do="attach"]'));
        record('Prepared analysis is reused and one roll is journaled', calls.length === count && ctx.chatMetadata.dicebound.history.length === 1);
        record('D20 reveals twenty triangular faces and final natural value', queryAllPolygons() === 20 && query('.db-die text').textContent === String(ctx.chatMetadata.dicebound.history[0].natural));
        click('[data-do="attach"]');
        record('Result is attached without sending', input.value.includes('[Dicebound — проверка]') && !query('#dicebound-dialog').open);
        await new Promise(resolve => setTimeout(resolve, 30));
        click('#dicebound-menu');
        change('[data-field="action"]', 'Говорю привет');
        click('[data-do="roll"]');
        await idle();
        record('Unnecessary action stops before roll', ctx.chatMetadata.dicebound.history.length === 1 && query('.db-ai-note').textContent.includes('Бросок не нужен') && !query('[data-do="attach"]'));
        service.sendRequest = async () => ({ content: '{"decision":"check","check":"flying"}' });
        change('[data-field="action"]', 'Поднимаюсь по стене');
        click('[data-do="roll"]');
        await idle();
        record('Invalid AI output neither rolls nor consumes effects', ctx.chatMetadata.dicebound.history.length === 1 && query('[data-status]').classList.contains('db-error'));
        let finish;
        service.sendRequest = () => new Promise(resolve => { finish = resolve; });
        click('[data-do="analyze-check"]');
        click('[data-do="cancel"]');
        await idle();
        finish({ content: JSON.stringify({ decision: 'unnecessary', reason: 'Stale output' }) });
        await new Promise(resolve => setTimeout(resolve, 30));
        record('Cancelled late response cannot change analysis', !query('.db-ai-note'));
        click('[data-do="analyze-check"]');
        ctx.chatId = 'different-chat';
        await ctx.eventSource.emit('chat-change');
        finish({ content: JSON.stringify({ decision: 'unnecessary', reason: 'Wrong chat' }) });
        await new Promise(resolve => setTimeout(resolve, 30));
        record('Chat change cancels request and closes panel', !query('#dicebound-dialog').open);
        click('[data-open="settings"]');
        change('[data-config="auto"]', false);
        change('[data-config="animation"]', false);
        click('[data-tab="roll"]');
        change('[data-field="action"]', 'Ручная проверка');
        click('[data-do="roll"]');
        await waitFor(() => query('[data-do="attach"]'));
        record('Manual mode rolls without an AI request', query('[data-do="attach"]') && ctx.chatMetadata.dicebound.history.length === 2);
    } catch (error) { results.push({ ok: false, error: error.message }); }
    finally {
        query('#dicebound-dialog')?.close();
        service.sendRequest = originalRequest;
        ctx.extensionSettings = original.settings; ctx.chatMetadata = original.metadata; ctx.chat = original.chat; ctx.chatId = original.chatId;
        input.value = originalDraft;
        ctx.saveSettingsDebounced(); await ctx.saveMetadata();
        await ctx.eventSource.emit('chat-change');
    }
    return results;
}

function queryAllPolygons() { return document.querySelectorAll('.db-die polygon').length; }
