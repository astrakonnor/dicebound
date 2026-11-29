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
