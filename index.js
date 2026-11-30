import {
    ABILITIES, SKILLS, CLASSES, EFFECT_PRESETS, newSheet, normalizeSheet, modifier, signed,
    rollCheck, consumeEffects, outcome, formula, checkInfo, effectMatches,
    attachResult, stripResultNote, suggestCheck, parseDice, integer,
} from './engine.js';
import { checkMessages, heroMessages, loreContext, requestAI, validateCheck, validateHero, recentPosts, resolveAttempt, evidenceSources, reconcileEffects } from './ai.js';
import { dieMarkup } from './d20.js';
import { showRoll } from './roll-view.js';
import { decorateResultMessages } from './result-format.js';

const KEY = 'dicebound';
const context = () => globalThis.SillyTavern.getContext();
const uniqueId = () => globalThis.crypto.randomUUID?.() ?? Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const state = { tab: 'roll', actor: '', action: '', check: 'persuasion', dc: 15, mode: 'normal', situational: 0, result: null, scope: '', initialized: false };
let dialog;
let operation = null;
let rolling = false;
let rollPresentation = null;
state.analysis = null;
state.actionMode = 'auto';
state.actionSource = 'draft';
state.actionLabel = '';

function settings() {
    const store = context().extensionSettings;
    store[KEY] ??= { version: 1, sheets: {}, criticals: true };
    store[KEY].sheets ??= {};
    store[KEY].ai ??= { profileId: '', auto: true, timeout: 120 };
    store[KEY].lorebooks ??= {};
    store[KEY].analyses ??= {};
    store[KEY].animation ??= true;
    return store[KEY];
}

function saveSettings() {
    context().saveSettingsDebounced();
}

function chatScope() {
    const ctx = context();
    return JSON.stringify([ctx.groupId ?? null, ctx.characters[ctx.characterId]?.avatar ?? null, ctx.chatId ?? ctx.getCurrentChatId?.() ?? null]);
}

function hasChat() {
    const ctx = context();
    return Boolean(ctx.groupId != null || ctx.characters[ctx.characterId]);
}

function actors() {
    const ctx = context();
    const playerName = ctx.name1 || 'Мой герой';
    const result = [{ key: `player:${playerName}`, name: `${playerName} · мой герой`, defaultName: playerName }];
    const group = ctx.groups?.find(item => String(item.id) === String(ctx.groupId));
    const characters = group
        ? ctx.characters.filter(character => group.members?.includes(character.avatar))
        : [ctx.characters[ctx.characterId]].filter(Boolean);
    for (const character of characters) {
        result.push({ key: `character:${character.avatar}`, name: `${character.name} · персонаж`, defaultName: character.name });
    }
    return result;
}

function sheet() {
    const list = actors();
    const actor = list.find(item => item.key === state.actor) || list[0];
    state.actor = actor.key;
    const store = settings();
    if (!Object.hasOwn(store.sheets, actor.key)) store.sheets[actor.key] = newSheet(actor.defaultName);
    return store.sheets[actor.key];
}

function sceneEffects() {
    return context().chatMetadata?.[KEY]?.aiEffects?.[state.actor] || [];
}

function effectiveSheet() {
    const current = sheet();
    return { ...current, effects: [...current.effects, ...sceneEffects()] };
}

function applyEffects(effects) {
    sheet().effects = effects.filter(effect => effect.origin !== 'ai-scene');
    const ctx = context();
    ctx.chatMetadata[KEY] ??= {};
    ctx.chatMetadata[KEY].aiEffects ??= {};
    ctx.chatMetadata[KEY].aiEffects[state.actor] = effects.filter(effect => effect.origin === 'ai-scene');
}

async function saveAIState() {
    saveSettings();
    try { await context().saveMetadata(); }
    catch { notify('Данные обновлены, но эффекты сцены не удалось сохранить на сервере.', true); }
}

function syncAttempt(force = false) {
    if (state.actionMode !== 'auto' && !force) return;
    const resolved = resolveAttempt(postText(), context().chat, context().name1);
    if (state.action !== resolved.text || state.actionSource !== resolved.source) invalidateResult();
    state.action = resolved.text;
    state.actionSource = resolved.source;
    state.actionLabel = resolved.label;
    state.actionMode = 'auto';
}

function notify(message, error = false) {
    globalThis.toastr?.[error ? 'error' : 'info'](message, 'Dicebound');
    const status = dialog?.querySelector('[data-status]');
    if (status) { status.textContent = message; status.classList.toggle('db-error', error); }
}

function options(entries, selected) {
    return entries.map(([value, label]) => `<option value="${escape(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${escape(label)}</option>`).join('');
}

function checks(selected, targets = false) {
    return `${targets ? '<option value="all">Все проверки</option>' : ''}
        <optgroup label="Навыки">${options(Object.entries(SKILLS).map(([key, [name]]) => [targets ? `skill:${key}` : key, name]), selected)}</optgroup>
        <optgroup label="Характеристики">${options(Object.entries(ABILITIES).map(([key, name]) => [targets ? `ability:${key}` : key, name]), selected)}</optgroup>`;
}

function render() {
    if (!dialog) return;
    const current = effectiveSheet();
    dialog.innerHTML = `
        <div class="db-shell">
            <header class="db-header">
                <div><div class="db-eyebrow">A LITTLE CHANCE. A NEW STORY.</div><h2>Dicebound <span>d20</span></h2></div>
                <button type="button" class="db-icon" data-do="close" aria-label="Закрыть">✕</button>
            </header>
            <div class="db-actor"><label for="db-actor">Кто действует?</label><select id="db-actor" data-field="actor">${options(actors().map(actor => [actor.key, actor.name]), state.actor)}</select></div>
            <nav class="db-tabs" aria-label="Разделы Dicebound">
                ${[['roll', 'Бросок'], ['sheet', 'Лист героя'], ['history', 'Журнал'], ['settings', 'Настройки']].map(([id, name]) => `<button type="button" data-tab="${id}" aria-current="${state.tab === id ? 'page' : 'false'}">${name}</button>`).join('')}
            </nav>
            <main class="db-main">${state.tab === 'roll' ? rollView(current) : state.tab === 'sheet' ? sheetView(current) : state.tab === 'settings' ? settingsView() : historyView()}</main>
            <footer class="db-footer"><span data-status role="status">${operation ? '✧ ИИ изучает данные…' : rolling ? 'Кость в движении…' : 'Dicebound · ИИ готовит проверку, кость решает исход.'}</span>${operation ? '<button class="db-link" data-do="cancel">Отменить</button>' : ''}</footer>
        </div>`;
    if (operation || rolling) for (const control of dialog.querySelectorAll('button, input, select, textarea')) {
        if (!['close', 'cancel'].includes(control.dataset.do)) control.disabled = true;
    }
}

function rollView(current) {
    const info = checkInfo(state.check);
    const base = modifier(current.abilities[info.ability]) + (info.skill ? (current.skills[info.skill] || 0) * current.proficiency : 0);
    const effects = current.effects.filter(effect => effectMatches(effect, info));
    const result = state.result;
    const prepared = !settings().ai.auto || state.analysis?.decision === 'check';
    return `
        <div class="db-roll-grid">
            <section class="db-controls">
                <div class="db-section-title"><h3>Твоя попытка</h3><button type="button" class="db-link" data-do="from-post">Обновить из поста ↗</button></div>
                <label class="db-checkbox"><input type="checkbox" data-field="actionAuto" ${state.actionMode === 'auto' ? 'checked' : ''}> Автоматически брать черновик / мой последний пост</label>
                <p class="db-hint">${escape(state.actionMode === 'auto' ? state.actionLabel : 'Свой текст попытки (можно вернуться к автоматическому источнику)')}</p>
                <label for="db-action" class="db-muted">Что ты хочешь сделать?</label>
                <textarea id="db-action" data-field="action" rows="4" maxlength="16000" placeholder="Напиши пост в поле SillyTavern — ИИ сам выделит попытку…">${escape(state.action)}</textarea>
                <div class="db-row db-suggestion"><button type="button" class="db-secondary" data-do="analyze-check">✧ Разобрать с ИИ</button><button type="button" class="db-link" data-do="suggest">Без ИИ: ключевые слова</button></div>
                <p class="db-hint">Контекст: последние 5 постов + черновик + лорбук + лист героя. ИИ обновит эффекты и сам выберет проверку.</p>
                ${state.analysis ? `<aside class="db-ai-note"><strong>${state.analysis.decision === 'check' ? 'Решение ведущего' : state.analysis.decision === 'impossible' ? 'Попытка невозможна' : 'Бросок не нужен'}</strong><p>${escape(state.analysis.reason)}</p>${state.analysis.decision === 'check' ? `<p>Попытка: ${escape(state.analysis.attempt)}</p><p>Успех: ${escape(state.analysis.success)}</p><p>Провал: ${escape(state.analysis.failure)}</p>` : ''}</aside>` : ''}
                <details class="db-manual-controls" ${prepared ? 'open' : ''}><summary>${prepared ? `Проверка: ${escape(info.name)} · DC ${state.dc}` : 'Проверку, сложность и модификаторы выберет ИИ'}</summary>
                <div class="db-two">
                    <label>Проверка<select data-field="check">${checks(state.check)}</select></label>
                    <label>Сложность · DC<input data-field="dc" type="number" min="1" max="40" value="${state.dc}"></label>
                </div>
                <div class="db-difficulties" aria-label="Быстрая сложность">${[[5, 'Легчайшая'], [10, 'Лёгкая'], [15, 'Средняя'], [20, 'Трудная'], [25, 'Очень трудная'], [30, 'Почти невозможная']].map(([dc, label]) => `<button type="button" data-dc="${dc}" title="${label}" aria-pressed="${state.dc === dc}">${dc}</button>`).join('')}</div>
                <div class="db-two">
                    <label>Режим<select data-field="mode">${options([['normal', 'Обычный · 1d20'], ['advantage', 'Преимущество · лучший из 2'], ['disadvantage', 'Помеха · худший из 2']], state.mode)}</select></label>
                    <label>Бонус ситуации<input data-field="situational" type="number" min="-20" max="20" value="${state.situational}"></label>
                </div>
                </details>
                <div class="db-breakdown"><span>${escape(current.name)}${current.classId ? ` · ${escape(CLASSES[current.classId])}` : ' · класс подберёт ИИ'}${prepared ? ` · ${escape(info.name)}` : ''}</span>${prepared ? `<strong>${signed(base)}</strong>` : ''}</div>
                ${prepared ? `<div class="db-chips">${effects.length ? effects.map(effect => `<span class="db-chip">${escape(effect.name)} ${effect.bonus ? signed(effect.bonus) : ''} ${escape(effect.dice)}${effect.mode === 'advantage' ? ' ↑' : effect.mode === 'disadvantage' ? ' ↓' : ''}${effect.remaining != null ? ` · ${effect.remaining}×` : ''}</span>`).join('') : '<span class="db-muted">Нет активных эффектов для этой проверки.</span>'}</div>` : '<p class="db-hint">Достаточно нажать кнопку ниже: ИИ разберёт пост и рассчитает подготовку к броску.</p>'}
                <label class="db-checkbox"><input type="checkbox" data-field="criticals" ${settings().criticals ? 'checked' : ''}> Критические 1 и 20, как в BG3</label>
                <button type="button" class="db-primary" data-do="roll">${settings().ai.auto ? '✧ ИИ → бросок d20' : 'Бросить d20'} <span>→</span></button>
                <p class="db-hint">Каждый бросок тратит заряд подходящих временных эффектов, даже если не отправлять результат.</p>
            </section>
            <section class="db-result ${result && !rolling ? (result.success ? 'db-success' : 'db-failure') : ''}" aria-live="polite">
                <div class="db-eyebrow">${result ? escape(result.checkName) : 'ПУСТЬ РЕШИТ СУДЬБА'}</div>
                <div class="db-dice-stage"><div class="db-die-wrap">${dieMarkup(result?.natural ?? 20)}</div></div>
                ${result && !rolling ? `<h3>${outcome(result)}</h3>
                    <div class="db-total">${result.total} <span>/ DC ${result.dc}</span></div>
                    <p class="db-muted">${result.d20.length === 2 ? `Кости: ${result.d20.join(' и ')} · ${result.mode === 'advantage' ? 'выбрана лучшая' : 'выбрана худшая'}` : `На кости: ${result.natural}`}</p>
                    <p class="db-formula">${escape(formula(result))}</p>
                    <p class="db-result-action">${escape(result.actor)}: ${escape(result.action)}</p>
                    <button type="button" class="db-primary" data-do="attach">Добавить результат в пост</button>
                    <p class="db-hint">После этого отправь пост обычной кнопкой SillyTavern.</p>`
        : rolling ? '<h3>Судьба в движении…</h3><p class="db-muted">d20 + характеристика + бонусы</p>' : '<h3>У каждой попытки<br>есть своя история.</h3><p class="db-muted">Опиши действие — ИИ оценит риск,<br>навык и сложность.</p><div class="db-empty-rule">d20 + характеристика + бонусы ≥ DC</div>'}
            </section>
        </div>`;
}

function sheetView(current) {
    return `
        <div class="db-section-title"><h3>Лист героя</h3><div class="db-row"><button type="button" class="db-link" data-do="export">Экспорт ↓</button><button type="button" class="db-link" data-do="import">Импорт ↑</button></div></div>
        ${loreView()}
        <p class="db-hint">ИИ подбирает класс, характеристики, владение и эффекты по истории. Любую оценку можно поправить вручную.</p>
        <section class="db-ai-note"><label>Класс героя<select data-sheet="classId">${options([['', 'ИИ подберёт класс'], ...Object.entries(CLASSES)], current.classId || '')}</select></label><p>${escape(current.classReason || 'Нажми «Заполнить лист с ИИ» или начни автоматический разбор попытки.')}</p></section>
        <div class="db-two"><label>Имя в результатах<input data-sheet="name" maxlength="100" value="${escape(current.name)}"></label><label>Бонус владения<input data-sheet="proficiency" type="number" min="0" max="10" value="${current.proficiency}"></label></div>
        <div class="db-row db-preset"><label>Быстрый шаблон<select data-preset><option value="custom">Чистый лист</option><option value="warrior">Воин</option><option value="rogue">Плут</option><option value="mage">Маг</option><option value="bard">Бард</option></select></label><button type="button" class="db-secondary" data-do="preset">Применить</button></div>
        <div class="db-abilities">${Object.entries(ABILITIES).map(([key, name]) => `<label>${escape(name)}<input type="number" min="1" max="30" data-ability="${key}" value="${current.abilities[key]}"><span>${signed(modifier(current.abilities[key]))}</span></label>`).join('')}</div>
        <details class="db-details"><summary>Навыки и владение <span>18 навыков</span></summary><div class="db-skills">${Object.entries(SKILLS).map(([key, [name, ability]]) => `<label><span>${escape(name)} <small>${ability.toUpperCase()}</small></span><select data-skill="${key}">${options([[0, 'Без владения'], [1, 'Владение'], [2, 'Компетентность ×2']], current.skills[key] || 0)}</select></label>`).join('')}</div></details>
        <div class="db-section-title"><h3>Баффы и дебаффы</h3><div class="db-row"><button type="button" class="db-link" data-do="analyze-check">✧ Обновить с ИИ</button><button type="button" class="db-link" data-do="add-effect">＋ Свой эффект</button></div></div>
        <div class="db-chips">${EFFECT_PRESETS.map((effect, index) => `<button type="button" class="db-chip" data-effect-preset="${index}">＋ ${escape(effect.name)}</button>`).join('')}</div>
        <p class="db-hint">Область «Ловкость» включает все навыки ловкости. Срок — число подходящих бросков; пустое поле = бессрочно. Преимущество и помеха взаимно отменяются.</p>
        <div class="db-effects">${current.effects.length ? current.effects.map((effect, index) => `
            <div class="db-effect ${effect.remaining === 0 || effect.enabled === false || effect.applicable === false ? 'db-inactive' : ''}" data-effect="${index}">
                <div class="db-row"><label class="db-checkbox"><input type="checkbox" data-effect-field="enabled" ${effect.enabled !== false ? 'checked' : ''}><span class="db-sr-only">Активен</span></label><input aria-label="Название эффекта" data-effect-field="name" value="${escape(effect.name)}" maxlength="100"><button type="button" class="db-icon" data-delete-effect="${index}" aria-label="Удалить эффект">×</button></div>
                ${effect.origin?.startsWith('ai-') ? `<p class="db-hint">✧ ${effect.origin === 'ai-lore' ? 'Особенность из лорбука/карточки' : 'Состояние этого чата'}${effect.applicable === false ? ' · не применяется к этой попытке' : ''}${effect.removed ? ' · снято' : ''}<br>${escape(effect.reason)}${effect.condition ? `<br>Условие: ${escape(effect.condition)}` : ''}<br>Источник: ${escape(effect.evidence?.ref)} · «${escape(effect.evidence?.quote)}»</p>` : ''}
                <div class="db-effect-fields">
                    <label>Область<select data-effect-field="target">${checks(effect.target, true)}</select></label>
                    <label>Бонус<input type="number" min="-20" max="20" data-effect-field="bonus" value="${effect.bonus}"></label>
                    <label>Кость<input data-effect-field="dice" placeholder="-1d4 / 1d4" value="${escape(effect.dice)}"></label>
                    <label>Режим<select data-effect-field="mode">${options([['normal', 'Обычный'], ['advantage', 'Преимущество'], ['disadvantage', 'Помеха']], effect.mode)}</select></label>
                    <label>Бросков<input type="number" min="0" max="999" data-effect-field="remaining" placeholder="∞" value="${effect.remaining ?? ''}"></label>
                </div>
            </div>`).join('') : '<div class="db-empty">Добавь особенности героя: талант к убеждению, ранение, благословение или усталость.</div>'}</div>`;
}

function profiles() {
    try { return context().ConnectionManagerRequestService?.getSupportedProfiles() || []; }
    catch { return []; }
}

function loreView() {
    const selected = settings().lorebooks[state.actor] || '';
    const names = context().getWorldInfoNames?.() || [];
    const choices = [['', 'Только описание героя'], ...names.map(name => [name, name])];
    if (selected && !names.includes(selected)) choices.push([selected, `${selected} · недоступен`]);
    const analysis = settings().analyses[state.actor];
    return `<section class="db-ai-card"><div class="db-eyebrow">CHARACTER FORGE</div><h3>Герой из твоей истории</h3>
        <p class="db-hint">Выбери лорбук с биографией и способностями этого героя. ИИ сопоставит факты с характеристиками D&D.</p>
        <label>Лорбук выбранного героя<select data-config="lorebook">${options(choices, selected)}</select></label>
        <button type="button" class="db-primary" data-do="analyze-hero">✧ Заполнить лист с ИИ</button>
        <p class="db-hint">Подбирает класс, характеристики и навыки; обновляет ИИ-эффекты по лорбуку и 5 последним постам. Ручные эффекты сохраняются.</p>
        ${analysis ? `<details><summary>Обоснование ИИ · ${escape(analysis.source)}</summary><p class="db-analysis-text">${escape(analysis.reason)}</p></details>` : ''}</section>`;
}

function settingsView() {
    const config = settings();
    const list = profiles();
    const choices = [['', 'Выбери профиль подключения'], ...list.map(profile => [profile.id, `${profile.name}${profile.model ? ` · ${profile.model}` : ''}`])];
    if (config.ai.profileId && !list.some(profile => profile.id === config.ai.profileId)) choices.push([config.ai.profileId, 'Сохранённый профиль недоступен']);
    return `<section class="db-ai-card"><div class="db-eyebrow">YOUR STORY. YOUR GAME MASTER.</div><h3>ИИ-ведущий</h3>
        <p class="db-hint">Создай профиль в Connection Manager SillyTavern и выбери его здесь. Модель и API берутся из этого профиля.</p>
        <label>Профиль для разбора сцен и героев<select data-config="profileId">${options(choices, config.ai.profileId)}</select></label>
        <button class="db-link" data-do="refresh">↻ Обновить списки профилей и лорбуков</button>
        <label class="db-checkbox"><input type="checkbox" data-config="auto" ${config.ai.auto ? 'checked' : ''}> Автоматически анализировать попытку перед броском</label>
        <label>Тайм-аут ИИ, секунд<input type="number" min="15" max="600" data-config="timeout" value="${config.ai.timeout}"></label>
        <p class="db-hint">ИИ читает последние 5 несистемных постов, выбранный лорбук и черновик. Сам выделяет попытку, определяет навык/DC и обновляет баффы и дебаффы. Если класс ещё не выбран, сначала заполняет лист. Запрос запускается кнопкой разбора или броска, а не на каждую набранную букву.</p>
        </section><section class="db-ai-card"><h3>Правила и оформление</h3>
        <label class="db-checkbox"><input type="checkbox" data-field="criticals" ${config.criticals ? 'checked' : ''}> Критические 1 и 20, как в BG3</label>
        <label class="db-checkbox"><input type="checkbox" data-config="animation" ${config.animation ? 'checked' : ''}> Объёмная анимация d20</label>
        <p class="db-hint">Без критических исход определяется суммой, как в D&D-проверках характеристик. Настройка уменьшения движения в системе учитывается автоматически.</p></section>${loreView()}`;
}

function cancelOperation(message = 'Запрос отменён.') {
    operation?.controller.abort(new Error(message));
}

async function withAI(task) {
    if (operation || rolling) return;
    const op = { controller: new AbortController(), scope: chatScope(), actor: state.actor };
    operation = op;
    const signal = op.controller.signal;
    const config = { ...settings().ai };
    const timer = setTimeout(() => op.controller.abort(new Error('Время ожидания ИИ истекло. Повтори запрос или увеличь тайм-аут.')), integer(config.timeout, 15, 600, 120) * 1000);
    const assertCurrent = () => {
        signal.throwIfAborted();
        if (op.scope !== chatScope() || op.actor !== state.actor) throw new Error('Чат или герой изменился. Повтори анализ.');
    };
    render();
    let abortHandler;
    try {
        const cancelled = new Promise((_, reject) => {
            abortHandler = () => reject(signal.reason);
            signal.addEventListener('abort', abortHandler, { once: true });
        });
        return await Promise.race([task({ signal, config, assertCurrent }), cancelled]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abortHandler);
        if (operation === op) operation = null;
        render();
    }
}

function analysisKey(lore = '') {
    const resolved = state.actionMode === 'auto' ? resolveAttempt(postText(), context().chat, context().name1) : { text: state.action, source: 'manual' };
    return JSON.stringify({ scope: chatScope(), actor: state.actor, sheet: effectiveSheet(), posts: recentPosts(context().chat),
        action: resolved.text, actionSource: resolved.source, lore, book: settings().lorebooks[state.actor], profile: settings().ai.profileId });
}

async function analyzeCheck() {
    syncAttempt();
    if (state.action.length > 16000) throw new Error('Пост длиннее 16 000 символов. Выдели нужную попытку в поле Dicebound.');
    const source = settings().lorebooks[state.actor] || 'Описание героя';
    if (!sheet().classId || settings().analyses[state.actor]?.source !== source) {
        await analyzeHero();
        if (!dialog.open) return;
        syncAttempt();
    }
    return withAI(async ({ signal, config, assertCurrent }) => {
        const before = analysisKey();
        const { lore, description } = await heroSources();
        assertCurrent();
        if (before !== analysisKey()) throw new Error('Пост или сцена изменились. Повтори анализ.');
        const key = analysisKey(lore);
        if (state.analysis && state.analysisKey === key) return state.analysis;
        const current = effectiveSheet();
        const messages = checkMessages({ actor: state.actor, sheet: current, chat: context().chat, action: state.action, actionSource: state.actionSource, lore, description });
        const result = validateCheck(await requestAI(context(), config, messages, signal, 3600), evidenceSources(lore, context().chat), current.effects);
        assertCurrent();
        if (key !== analysisKey(lore)) throw new Error('Сцена или черновик изменились во время анализа. Повтори запрос.');
        const updated = reconcileEffects(current.effects, result.effects);
        invalidateResult();
        applyEffects(updated);
        state.analysis = result; state.analysisKey = analysisKey(lore);
        if (result.decision === 'check') { state.check = result.check; state.dc = result.dc; state.mode = result.mode; state.situational = 0; }
        await saveAIState();
        assertCurrent();
        return result;
    });
}

async function heroSources() {
    const ctx = context();
    const source = settings().lorebooks[state.actor];
    const character = ctx.characters.find(item => `character:${item.avatar}` === state.actor);
    const description = state.actor.startsWith('player:') ? ctx.powerUserSettings?.persona_description || ''
        : [character?.description || character?.data?.description, character?.personality || character?.data?.personality].filter(Boolean).join('\n');
    const book = source ? loreContext(await ctx.loadWorldInfo(source)) : '';
    return { source, description, lore: [description ? `Описание героя:\n${description}` : '', book].filter(Boolean).join('\n') };
}

async function analyzeHero() {
    return withAI(async ({ signal, config, assertCurrent }) => {
        const ctx = context();
        const actor = state.actor;
        const current = effectiveSheet();
        const key = analysisKey();
        const { source, description, lore } = await heroSources();
        assertCurrent();
        if (!lore && !description.trim()) throw new Error('Выбери лорбук героя или заполни описание персоны/персонажа в SillyTavern.');
        if (key !== analysisKey()) throw new Error('Сцена изменилась. Повтори анализ.');
        const sourceChanged = settings().analyses[actor]?.source !== (source || 'Описание героя');
        const retained = sourceChanged ? current.effects.filter(effect => effect.origin !== 'ai-lore') : current.effects;
        const result = validateHero(await requestAI(ctx, config, heroMessages({ actor: current.name, description, lore, chat: ctx.chat, sheet: { ...current, effects: retained } }), signal, 4000), current.name, evidenceSources(lore, ctx.chat), retained);
        assertCurrent();
        if (key !== analysisKey()) throw new Error('Сцена изменилась во время анализа. Повтори запрос.');
        const updated = reconcileEffects(retained, result.effects);
        settings().sheets[actor] = result.sheet;
        applyEffects(updated);
        settings().analyses[actor] = { source: source || 'Описание героя', reason: result.reason, at: new Date().toISOString() };
        invalidateResult(); await saveAIState();
        assertCurrent();
    });
}

function historyView() {
    const history = context().chatMetadata?.[KEY]?.history || [];
    return `<div class="db-section-title"><h3>Броски этого чата</h3><span class="db-muted">Последние 50</span></div>
        <p class="db-hint">Здесь хранятся и неотправленные броски. Повторная генерация ответа не перебрасывает добавленную в пост кость.</p>
        ${history.length ? [...history].reverse().map(result => `<article class="db-history-item ${result.success ? 'db-success' : 'db-failure'}"><div class="db-section-title"><strong>${escape(result.actor)} · ${escape(result.checkName)}</strong><time>${escape(new Date(result.at).toLocaleString('ru-RU'))}</time></div><p>${escape(result.action)}</p><div class="db-section-title"><span>${escape(formula(result))}</span><strong>${escape(outcome(result))} · DC ${result.dc}</strong></div></article>`).join('') : '<div class="db-empty">Пока здесь тихо. Первый бросок начнёт историю.</div>'}`;
}

function resetForContext() {
    cancelOperation('Чат или персона изменились. Запрос отменён.');
    rollPresentation?.close();
    state.scope = chatScope();
    state.actor = '';
    state.action = '';
    state.actionMode = 'auto';
    state.result = null;
    state.analysis = null;
    if (dialog?.open) dialog.close();
}

function closePanel() {
    cancelOperation();
    rollPresentation?.close();
    dialog?.close();
}

function openPanel(tab) {
    if (state.scope !== chatScope()) resetForContext();
    sheet();
    syncAttempt(true);
    if (typeof tab === 'string') state.tab = tab;
    if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = 'dicebound-dialog';
        dialog.setAttribute('aria-label', 'Dicebound — проверки d20');
        dialog.addEventListener('click', event => {
            if (event.target === dialog) closePanel();
            void handleClick(event).catch(error => { console.error('[Dicebound]', error); notify(error.message, true); });
        });
        dialog.addEventListener('input', onInput);
        dialog.addEventListener('change', onChange);
        // Native close events may arrive after a quick reopen; do not abort its new request.
        dialog.addEventListener('close', () => { if (!dialog.open) { cancelOperation(); rollPresentation?.close(); } });
        dialog.addEventListener('cancel', () => { cancelOperation(); rollPresentation?.close(); });
        document.body.append(dialog);
    }
    render();
    if (!dialog.open) dialog.showModal();
}

function invalidateResult() {
    state.result = null;
    state.analysis = null;
    dialog?.querySelector('.db-controls .db-ai-note')?.remove();
    const attach = dialog?.querySelector('[data-do="attach"]');
    if (attach) {
        attach.disabled = true;
        attach.textContent = 'Настройки изменились — брось снова';
    }
}

function onInput(event) {
    const field = event.target.dataset.field;
    if (field === 'action') {
        state.action = event.target.value; state.actionMode = 'manual'; state.actionSource = 'manual'; invalidateResult();
        const toggle = dialog?.querySelector('[data-field="actionAuto"]');
        if (toggle) toggle.checked = false;
    }
    // Other controls commit on change, so number inputs may be freely edited.
}

function onChange(event) {
    const element = event.target;
    const data = element.dataset;
    try {
        if (data.config) {
            const key = data.config;
            if (key === 'lorebook') settings().lorebooks[state.actor] = element.value;
            else if (key === 'animation') settings().animation = element.checked;
            else settings().ai[key] = key === 'auto' ? element.checked : key === 'timeout' ? integer(element.value, 15, 600, 120) : element.value;
            invalidateResult(); saveSettings(); render(); return;
        }
        if (data.field) {
            if (data.field === 'actionAuto') { state.actionMode = element.checked ? 'auto' : 'manual'; state.actionSource = 'manual'; syncAttempt(); invalidateResult(); render(); return; }
            if (data.field === 'actor') { state.actor = element.value; invalidateResult(); }
            else if (data.field === 'criticals') { settings().criticals = element.checked; saveSettings(); }
            else if (data.field === 'dc') state.dc = integer(element.value, 1, 40, 15);
            else if (data.field === 'situational') state.situational = integer(element.value, -20, 20);
            else if (['action', 'check', 'mode'].includes(data.field)) state[data.field] = element.value;
            // A result is an immutable snapshot. Editing the check form clears it.
            invalidateResult();
            if (element.tagName === 'SELECT' || element.type === 'checkbox') render();
            else if (data.field === 'dc') {
                for (const button of dialog.querySelectorAll('[data-dc]')) button.setAttribute('aria-pressed', String(Number(button.dataset.dc) === state.dc));
            }
            return;
        }
        const current = sheet();
        if (data.sheet === 'name') current.name = element.value.trim().slice(0, 100) || 'Мой герой';
        else if (data.sheet === 'classId') { current.classId = element.value; current.classReason = 'Класс выбран вручную.'; }
        else if (data.sheet === 'proficiency') current.proficiency = integer(element.value, 0, 10, 2);
        else if (data.ability) current.abilities[data.ability] = integer(element.value, 1, 30, 10);
        else if (data.skill) current.skills[data.skill] = integer(element.value, 0, 2);
        else if (data.effectField) {
            const effect = effectiveSheet().effects[Number(element.closest('[data-effect]').dataset.effect)];
            const key = data.effectField;
            if (key === 'dice') { parseDice(element.value); effect.dice = element.value.trim().toLowerCase(); }
            else if (key === 'enabled') { effect.enabled = element.checked; if (element.checked) effect.removed = false; }
            else if (key === 'remaining') effect.remaining = element.value === '' ? null : integer(element.value, 0, 999);
            else if (key === 'bonus') effect.bonus = integer(element.value, -20, 20);
            else effect[key] = element.value;
        } else return;
        invalidateResult();
        saveSettings();
        if (data.effectField) void context().saveMetadata().catch(() => notify('Не удалось сохранить эффекты сцены.', true));
        // Keep expanded skill editor open when a skill is changed.
        if (element.tagName === 'SELECT' || element.type === 'checkbox') {
            const expanded = dialog.querySelector('.db-details')?.open;
            render();
            if (expanded) dialog.querySelector('.db-details').open = true;
        } else if (data.ability) {
            element.parentElement.querySelector('span').textContent = signed(modifier(current.abilities[data.ability]));
        }
    } catch (error) { notify(error.message, true); }
}

function postText() {
    return stripResultNote(document.querySelector('#send_textarea')?.value || '');
}

async function handleClick(event) {
    const button = event.target.closest('button');
    if (!button || !dialog.contains(button)) return;
    if ((operation || rolling) && !['close', 'cancel'].includes(button.dataset.do)) return;
    if (button.dataset.tab) { state.tab = button.dataset.tab; render(); return; }
    if (button.dataset.dc) { state.dc = Number(button.dataset.dc); invalidateResult(); render(); return; }
    if (button.dataset.effectPreset != null) {
        addEffect(EFFECT_PRESETS[Number(button.dataset.effectPreset)]); return;
    }
    if (button.dataset.deleteEffect != null) {
        const effects = effectiveSheet().effects;
        const index = Number(button.dataset.deleteEffect);
        if (effects[index].origin?.startsWith('ai-') && !effects[index].removed) { effects[index].enabled = false; effects[index].removed = true; }
        else effects.splice(index, 1);
        applyEffects(effects);
        invalidateResult(); await saveAIState(); render(); return;
    }
    switch (button.dataset.do) {
        case 'cancel': cancelOperation(); break;
        case 'refresh': render(); break;
        case 'analyze-check': await analyzeCheck(); break;
        case 'analyze-hero': await analyzeHero(); break;
        case 'close': closePanel(); break;
        case 'from-post':
            syncAttempt(true); invalidateResult(); render();
            if (!state.action) notify('Поле поста пока пустое. Можно написать попытку прямо здесь.');
            break;
        case 'suggest': {
            if (!state.action.trim()) state.action = postText().slice(0, 4000);
            const suggestion = suggestCheck(state.action);
            if (suggestion) state.check = suggestion;
            invalidateResult(); render();
            notify(suggestion ? 'Навык подсказан по словам в тексте. Проверь, подходит ли он к твоей попытке.' : 'Не нашлось явных ключевых слов. Выбери навык вручную.');
            break;
        }
        case 'roll': {
            if (settings().ai.auto) {
                const analysis = await analyzeCheck();
                if (analysis?.decision !== 'check' || !dialog.open) break;
            }
            await performRoll(); break;
        }
        case 'attach': attachToPost(); break;
        case 'add-effect': addEffect({ name: 'Новый эффект', target: 'all', bonus: 0, dice: '', mode: 'normal', remaining: null }); break;
        case 'preset': {
            const preset = dialog.querySelector('[data-preset]').value;
            if (!globalThis.confirm('Заменить характеристики и навыки выбранным шаблоном? Эффекты сохранятся.')) return;
            const current = sheet();
            settings().sheets[state.actor] = { ...newSheet(current.name, preset), effects: current.effects };
            invalidateResult(); saveSettings(); render(); break;
        }
        case 'export': exportSheet(); break;
        case 'import': importSheet(); break;
    }
}

function addEffect(template) {
    if (effectiveSheet().effects.length >= 40) return notify('В одном листе вместе с состояниями чата может быть до 40 эффектов.', true);
    sheet().effects.push({ ...structuredClone(template), id: uniqueId(), enabled: true });
    invalidateResult(); saveSettings(); render();
}

async function performRoll() {
    if (rolling || operation) return;
    if (!hasChat() || state.scope !== chatScope()) throw new Error('Чат изменился. Открой Dicebound заново.');
    const action = state.analysis?.decision === 'check' ? state.analysis.attempt : state.action.trim() || postText().slice(0, 4000).trim();
    if (!action) throw new Error('Сначала опиши действие — в посте или в поле попытки.');
    const current = effectiveSheet();
    const result = {
        ...rollCheck({ sheet: current, check: state.check, dc: state.dc, mode: state.mode, situational: state.situational, criticals: settings().criticals, action }),
        adjudication: state.analysis?.decision === 'check' ? structuredClone(state.analysis) : null,
        id: uniqueId(), at: new Date().toISOString(),
    };
    const scope = state.scope;
    const actor = state.actor;
    consumeEffects(current, result);
    saveSettings();
    state.action = action;
    state.result = result;
    const ctx = context();
    ctx.chatMetadata[KEY] ??= { history: [] };
    const history = ctx.chatMetadata[KEY].history || [];
    ctx.chatMetadata[KEY].history = [...history, result].slice(-50);
    rolling = true;
    render();
    let journalError;
    let choice;
    try {
        rollPresentation = showRoll(result, { animation: settings().animation });
        [choice] = await Promise.all([rollPresentation.result,
            Promise.resolve().then(() => ctx.saveMetadata()).catch(error => { journalError = error; })]);
    } finally {
        rollPresentation?.close();
        rollPresentation = null;
        rolling = false;
        if (scope === chatScope() && actor === state.actor) {
            render();
            if (journalError) notify('Бросок рассчитан, но журнал не удалось сохранить на сервере.', true);
        }
    }
    if (choice === 'attach' && scope === chatScope() && actor === state.actor) attachToPost();
}

function attachToPost() {
    if (!state.result || state.scope !== chatScope()) throw new Error('Сначала сделай бросок в этом чате.');
    const input = document.querySelector('#send_textarea');
    if (!input) throw new Error('Не найдено поле ввода поста SillyTavern.');
    const text = postText().trim() ? input.value : state.result.action;
    input.value = attachResult(text, state.result);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    closePanel();
    input.focus();
    notify('Результат добавлен к посту. Теперь его можно отправить.');
}

function exportSheet() {
    const blob = new Blob([JSON.stringify({ format: 'dicebound-sheet', version: 1, sheet: sheet() }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'dicebound-sheet.json';
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function importSheet() {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,application/json';
    const actor = state.actor;
    const scope = state.scope;
    input.addEventListener('change', async () => {
        try {
            const file = input.files?.[0];
            if (!file) return;
            if (file.size > 200_000) throw new Error('Лист слишком большой: максимум 200 КБ.');
            const parsed = JSON.parse(await file.text());
            const imported = normalizeSheet(parsed.sheet ?? parsed);
            if (scope !== chatScope() || actor !== state.actor) throw new Error('Герой изменился. Повтори импорт.');
            if (imported.effects.length + sceneEffects().length > 40) throw new Error('Импорт вместе с состояниями этого чата превысит лимит 40 эффектов.');
            for (const effect of imported.effects) if (effect.origin === 'ai-scene') effect.origin = 'manual';
            if (!globalThis.confirm('Заменить лист выбранного героя импортированным листом?')) return;
            settings().sheets[actor] = imported;
            invalidateResult(); saveSettings(); render(); notify('Лист импортирован.');
        } catch (error) { notify(error.message, true); }
    });
    input.click();
}

function initialize() {
    if (state.initialized) return;
    state.initialized = true;
    settings();
    const menu = document.querySelector('#extensionsMenu');
    if (menu) {
        const button = document.createElement('div');
        button.className = 'list-group-item flex-container flexGap5';
        button.id = 'dicebound-menu';
        button.tabIndex = 0;
        button.setAttribute('role', 'button');
        button.innerHTML = '<i class="fa-solid fa-dice-d20 extensionsMenuExtensionButton" aria-hidden="true"></i><span><b>Dicebound</b><small>ИИ-ведущий · лист героя · d20</small></span>';
        button.addEventListener('click', openPanel);
        button.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); openPanel(); } });
        menu.append(button);
    }
    const container = document.querySelector('#extensions_settings2') || document.querySelector('#extensions_settings');
    if (container) {
        const block = document.createElement('div');
        block.className = 'dicebound-settings';
        block.innerHTML = '<div class="db-entry-icon">✧</div><div><b>Dicebound <small>1.3</small></b><p>Твоя история. Твой герой. Немного судьбы.</p></div><button type="button" class="menu_button" data-open="roll">🎲 Бросок</button><button type="button" class="menu_button" data-open="settings">✧ ИИ и настройки</button>';
        for (const button of block.querySelectorAll('button')) button.addEventListener('click', () => openPanel(button.dataset.open));
        container.append(block);
    }
    const ctx = context();
    const events = ctx.eventTypes || ctx.event_types;
    for (const name of ['CHAT_CHANGED', 'PERSONA_CHANGED']) {
        if (events[name]) ctx.eventSource.on(events[name], resetForContext);
    }
    let cardFrame;
    const refreshCards = () => {
        cancelAnimationFrame(cardFrame);
        cardFrame = requestAnimationFrame(() => decorateResultMessages(document, context().chat));
    };
    for (const name of ['CHAT_CHANGED', 'USER_MESSAGE_RENDERED', 'CHARACTER_MESSAGE_RENDERED', 'MESSAGE_UPDATED', 'MESSAGE_SWIPED', 'MORE_MESSAGES_LOADED']) {
        if (events[name]) ctx.eventSource.on(events[name], refreshCards);
    }
    refreshCards();
    if (ctx.SlashCommandParser && ctx.SlashCommand) {
        ctx.SlashCommandParser.addCommandObject(ctx.SlashCommand.fromProps({
            name: 'dicebound', callback: () => { openPanel(); return ''; },
            helpString: 'Открыть Dicebound: проверка d20, лист героя и эффекты.',
        }));
    }
}

const ctx = context();
const ready = (ctx.eventTypes || ctx.event_types).APP_READY;
if (ready) ctx.eventSource.on(ready, initialize);
else if (globalThis.jQuery) globalThis.jQuery(initialize);
else initialize();
