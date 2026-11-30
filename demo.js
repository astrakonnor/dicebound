// Standalone preview only. SillyTavern loads index.js directly, never this file.
import { newSheet } from './engine.js';

function load(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; }
    catch { return fallback; }
}
const eventHandlers = new Map();
const hero = newSheet('Элира', 'bard');
hero.effects.push({ id: 'demo-guidance', name: 'Наставление', target: 'all', bonus: 0, dice: '1d4', mode: 'normal', remaining: null, enabled: true });
const mock = {
    extensionSettings: load('dicebound-demo-settings', { dicebound: { version: 1, criticals: true, sheets: { 'player:Элира': hero } } }),
    chatMetadata: load('dicebound-demo-chat', {}),
    name1: 'Элира', name2: 'Стражник',
    powerUserSettings: { persona_description: 'Элира — опытный бард, дипломат и артистка.' },
    chat: [
        { name: 'Стражник', mes: 'У Элиры ранена нога после падения.' },
        { name: 'Стражник', mes: 'Городские ворота закрыты до утра.' },
        { name: 'Элира', mes: 'Я подхожу к воротам.', is_user: true },
        { name: 'Стражник', mes: 'Стражник останавливает тебя: «Вход по пропускам».' },
        { name: 'Элира', mes: 'Мне нужно попасть в город до рассвета.', is_user: true },
    ],
    getWorldInfoNames: () => ['Элира — биография'],
    async loadWorldInfo() { return { entries: { 0: { comment: 'Элира', key: ['Элира'], content: 'Бард и дипломат. Харизма 16, ловкость 14. Обучена убеждению и выступлению. Амулет Элиры даёт +1 к Убеждению.' } } }; },
    ConnectionManagerRequestService: {
        getSupportedProfiles: () => [{ id: 'demo', name: 'Демо-ведущий', model: 'Имитация ИИ' }],
        async sendRequest(profile, messages, tokens, { signal }) {
            await new Promise((resolve, reject) => {
                const timer = setTimeout(resolve, 500);
                signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
            });
            signal.throwIfAborted();
            const data = JSON.parse(messages[1].content);
            const effects = { upsert: [], remove: [] };
            if (data.lore.includes('Амулет Элиры')) effects.upsert.push({ id: 'ai-lore-amulet', name: 'Амулет Элиры', target: 'skill:persuasion', bonus: 1, dice: '', mode: 'normal', remaining: null, condition: '', applicable: true, reason: 'Магический амулет из биографии.', evidence: { ref: 'lore', quote: 'Амулет Элиры даёт +1 к Убеждению.' } });
            const injury = data.lastFivePosts.find(post => post.text.includes('У Элиры ранена нога'));
            if (injury) effects.upsert.push({ id: 'ai-scene-leg-wound', name: 'Ранение ноги', target: 'ability:dex', bonus: 0, dice: '', mode: 'disadvantage', remaining: null, condition: 'Действия с опорой на ногу', applicable: /крад|бег|прыг/i.test(data.action || ''), reason: 'Раненая нога мешает двигаться.', evidence: { ref: injury.ref, quote: 'У Элиры ранена нога после падения.' } });
            const result = data.action === undefined ? { classId: 'bard', classReason: 'Элира — артистка и дипломат, что ближе всего к барду.', abilities: { str: 8, dex: 14, con: 12, int: 12, wis: 10, cha: 16 }, proficiency: 2, skills: { persuasion: 1, performance: 1 }, reason: 'Демо: Харизма 16 и Ловкость 14 указаны в биографии. Бард обучен убеждению и выступлению; остальные оценки — адаптация.', effects }
                : /отдых|привет/i.test(data.action) ? { decision: 'unnecessary', reason: 'Демо: обычное действие без риска не требует броска.', effects }
                    : { decision: 'check', attempt: data.action.slice(0, 4000), check: /крад/i.test(data.action) ? 'stealth' : 'persuasion', dc: 15, mode: 'normal', reason: 'Демо: стражник соблюдает приказ, но его можно убедить сделать исключение. Это средняя по сложности проверка Убеждения.', success: 'Стражник допускает исключение и пропускает героя.', failure: 'Стражник отказывает; придётся искать другой путь.', effects };
            return { content: JSON.stringify(result) };
        },
    },
    characters: [{ name: 'Стражник', avatar: 'guard.png' }],
    characterId: 0, groupId: null, groups: [], chatId: 'demo-gate',
    eventTypes: { APP_READY: 'ready', CHAT_CHANGED: 'chat-change', PERSONA_CHANGED: 'persona-change' },
    eventSource: {
        on(event, callback) {
            if (event === 'ready') callback();
            else { const list = eventHandlers.get(event) || []; list.push(callback); eventHandlers.set(event, list); }
        },
        async emit(event) { for (const callback of eventHandlers.get(event) || []) await callback(); },
    },
    saveSettingsDebounced() { localStorage.setItem('dicebound-demo-settings', JSON.stringify(mock.extensionSettings)); },
    async saveMetadata() { localStorage.setItem('dicebound-demo-chat', JSON.stringify(mock.chatMetadata)); },
};
globalThis.SillyTavern = { getContext: () => mock };
globalThis.toastr = Object.fromEntries(['info', 'error'].map(level => [level, message => {
    document.querySelector('#demo-toast').textContent = message;
}]));
await import('./index.js');
