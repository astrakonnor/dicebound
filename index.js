import {
    ABILITIES, SKILLS, EFFECT_PRESETS, newSheet, normalizeSheet, modifier, signed,
    rollCheck, consumeEffects, outcome, formula, checkInfo, effectMatches,
    attachResult, stripResultNote, suggestCheck, parseDice, integer,
} from './engine.js';

const KEY = 'dicebound';
const context = () => globalThis.SillyTavern.getContext();
const uniqueId = () => globalThis.crypto.randomUUID?.() ?? Array.from(globalThis.crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const state = { tab: 'roll', actor: '', action: '', check: 'persuasion', dc: 15, mode: 'normal', situational: 0, result: null, scope: '', initialized: false };
let dialog;

function settings() {
    const store = context().extensionSettings;
    store[KEY] ??= { version: 1, sheets: {}, criticals: true };
    store[KEY].sheets ??= {};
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

function dieSvg(value = '20') {
    return `<svg class="db-die" viewBox="0 0 160 170" role="img" aria-label="d20: ${escape(value)}">
        <path class="db-die-fill" d="M80 8 148 48 148 122 80 162 12 122 12 48Z"/>
        <path d="m80 8-40 57h80L80 8ZM12 48l28 17-28 57 40-9 28 49 28-49 40 9-28-57 28-17M40 65l12 48h56l12-48M52 113l-12-48m68 48 12-48"/>
        <text x="80" y="99" text-anchor="middle">${escape(value)}</text>
    </svg>`;
}

function render() {
    if (!dialog) return;
    const current = sheet();
    dialog.innerHTML = `
        <div class="db-shell">
            <header class="db-header">
                <div><div class="db-eyebrow">A LITTLE CHANCE. A NEW STORY.</div><h2>Dicebound <span>d20</span></h2></div>
                <button type="button" class="db-icon" data-do="close" aria-label="Закрыть">✕</button>
            </header>
            <div class="db-actor"><label for="db-actor">Кто действует?</label><select id="db-actor" data-field="actor">${options(actors().map(actor => [actor.key, actor.name]), state.actor)}</select></div>
            <nav class="db-tabs" aria-label="Разделы Dicebound">
                ${[['roll', 'Бросок'], ['sheet', 'Лист героя'], ['history', 'Журнал']].map(([id, name]) => `<button type="button" data-tab="${id}" aria-current="${state.tab === id ? 'page' : 'false'}">${name}</button>`).join('')}
            </nav>
            <main class="db-main">${state.tab === 'roll' ? rollView(current) : state.tab === 'sheet' ? sheetView(current) : historyView()}</main>
            <footer class="db-footer" data-status role="status">${state.tab === 'roll' ? 'Кость бросается локально. Историю продолжаешь ты.' : 'Изменения листа сохраняются автоматически.'}</footer>
        </div>`;
}

function rollView(current) {
    const info = checkInfo(state.check);
    const base = modifier(current.abilities[info.ability]) + (info.skill ? (current.skills[info.skill] || 0) * current.proficiency : 0);
    const effects = current.effects.filter(effect => effectMatches(effect, info));
    const result = state.result;
    return `
        <div class="db-roll-grid">
            <section class="db-controls">
                <div class="db-section-title"><h3>Твоя попытка</h3><button type="button" class="db-link" data-do="from-post">Взять из поста ↗</button></div>
                <label for="db-action" class="db-muted">Что ты хочешь сделать?</label>
                <textarea id="db-action" data-field="action" rows="4" maxlength="4000" placeholder="Пытаюсь убедить стражника пропустить меня в город…">${escape(state.action)}</textarea>
                <div class="db-row db-suggestion"><button type="button" class="db-secondary" data-do="suggest">✧ Подсказать навык</button><span class="db-muted">По ключевым словам</span></div>
                <div class="db-two">
                    <label>Проверка<select data-field="check">${checks(state.check)}</select></label>
                    <label>Сложность · DC<input data-field="dc" type="number" min="1" max="40" value="${state.dc}"></label>
                </div>
                <div class="db-difficulties" aria-label="Быстрая сложность">${[[5, 'Легчайшая'], [10, 'Лёгкая'], [15, 'Средняя'], [20, 'Трудная'], [25, 'Очень трудная'], [30, 'Почти невозможная']].map(([dc, label]) => `<button type="button" data-dc="${dc}" title="${label}" aria-pressed="${state.dc === dc}">${dc}</button>`).join('')}</div>
                <div class="db-two">
                    <label>Режим<select data-field="mode">${options([['normal', 'Обычный · 1d20'], ['advantage', 'Преимущество · лучший из 2'], ['disadvantage', 'Помеха · худший из 2']], state.mode)}</select></label>
                    <label>Бонус ситуации<input data-field="situational" type="number" min="-20" max="20" value="${state.situational}"></label>
                </div>
                <div class="db-breakdown"><span>${escape(current.name)} · ${escape(info.name)}</span><strong>${signed(base)}</strong></div>
                <div class="db-chips">${effects.length ? effects.map(effect => `<span class="db-chip">${escape(effect.name)} ${effect.bonus ? signed(effect.bonus) : ''} ${escape(effect.dice)}${effect.mode === 'advantage' ? ' ↑' : effect.mode === 'disadvantage' ? ' ↓' : ''}${effect.remaining != null ? ` · ${effect.remaining}×` : ''}</span>`).join('') : '<span class="db-muted">Нет активных эффектов для этой проверки.</span>'}</div>
                <label class="db-checkbox"><input type="checkbox" data-field="criticals" ${settings().criticals ? 'checked' : ''}> Критические 1 и 20, как в BG3</label>
                <button type="button" class="db-primary" data-do="roll">Бросить d20 <span>→</span></button>
                <p class="db-hint">Каждый бросок тратит заряд подходящих временных эффектов, даже если не отправлять результат.</p>
            </section>
            <section class="db-result ${result ? (result.success ? 'db-success' : 'db-failure') : ''}" aria-live="polite">
                <div class="db-eyebrow">${result ? escape(result.checkName) : 'ПУСТЬ РЕШИТ СУДЬБА'}</div>
                <div class="db-die-wrap">${dieSvg(result?.natural ?? '20')}</div>
                ${result ? `<h3>${outcome(result)}</h3>
                    <div class="db-total">${result.total} <span>/ DC ${result.dc}</span></div>
                    <p class="db-muted">${result.d20.length === 2 ? `Кости: ${result.d20.join(' и ')} · ${result.mode === 'advantage' ? 'выбрана лучшая' : 'выбрана худшая'}` : `На кости: ${result.natural}`}</p>
                    <p class="db-formula">${escape(formula(result))}</p>
                    <p class="db-result-action">${escape(result.actor)}: ${escape(result.action)}</p>
                    <button type="button" class="db-primary" data-do="attach">Добавить результат в пост</button>
                    <p class="db-hint">После этого отправь пост обычной кнопкой SillyTavern.</p>`
        : '<h3>У каждой попытки<br>есть своя история.</h3><p class="db-muted">Опиши действие, выбери проверку<br>и брось двадцатигранник.</p><div class="db-empty-rule">d20 + характеристика + бонусы ≥ DC</div>'}
            </section>
        </div>`;
}

function sheetView(current) {
    return `
        <div class="db-section-title"><h3>Лист героя</h3><div class="db-row"><button type="button" class="db-link" data-do="export">Экспорт ↓</button><button type="button" class="db-link" data-do="import">Импорт ↑</button></div></div>
        <p class="db-hint">Баффы и характеристики задаются здесь вручную. Карточка персонажа не изменяется.</p>
        <div class="db-two"><label>Имя в результатах<input data-sheet="name" maxlength="100" value="${escape(current.name)}"></label><label>Бонус владения<input data-sheet="proficiency" type="number" min="0" max="10" value="${current.proficiency}"></label></div>
        <div class="db-row db-preset"><label>Быстрый шаблон<select data-preset><option value="custom">Чистый лист</option><option value="warrior">Воин</option><option value="rogue">Плут</option><option value="mage">Маг</option><option value="bard">Бард</option></select></label><button type="button" class="db-secondary" data-do="preset">Применить</button></div>
        <div class="db-abilities">${Object.entries(ABILITIES).map(([key, name]) => `<label>${escape(name)}<input type="number" min="1" max="30" data-ability="${key}" value="${current.abilities[key]}"><span>${signed(modifier(current.abilities[key]))}</span></label>`).join('')}</div>
        <details class="db-details"><summary>Навыки и владение <span>18 навыков</span></summary><div class="db-skills">${Object.entries(SKILLS).map(([key, [name, ability]]) => `<label><span>${escape(name)} <small>${ability.toUpperCase()}</small></span><select data-skill="${key}">${options([[0, 'Без владения'], [1, 'Владение'], [2, 'Компетентность ×2']], current.skills[key] || 0)}</select></label>`).join('')}</div></details>
        <div class="db-section-title"><h3>Баффы и дебаффы</h3><button type="button" class="db-link" data-do="add-effect">＋ Свой эффект</button></div>
        <div class="db-chips">${EFFECT_PRESETS.map((effect, index) => `<button type="button" class="db-chip" data-effect-preset="${index}">＋ ${escape(effect.name)}</button>`).join('')}</div>
        <p class="db-hint">Область «Ловкость» включает все навыки ловкости. Срок — число подходящих бросков; пустое поле = бессрочно. Преимущество и помеха взаимно отменяются.</p>
        <div class="db-effects">${current.effects.length ? current.effects.map((effect, index) => `
            <div class="db-effect ${effect.remaining === 0 || effect.enabled === false ? 'db-inactive' : ''}" data-effect="${index}">
                <div class="db-row"><label class="db-checkbox"><input type="checkbox" data-effect-field="enabled" ${effect.enabled !== false ? 'checked' : ''}><span class="db-sr-only">Активен</span></label><input aria-label="Название эффекта" data-effect-field="name" value="${escape(effect.name)}" maxlength="100"><button type="button" class="db-icon" data-delete-effect="${index}" aria-label="Удалить эффект">×</button></div>
                <div class="db-effect-fields">
                    <label>Область<select data-effect-field="target">${checks(effect.target, true)}</select></label>
                    <label>Бонус<input type="number" min="-20" max="20" data-effect-field="bonus" value="${effect.bonus}"></label>
                    <label>Кость<input data-effect-field="dice" placeholder="-1d4 / 1d4" value="${escape(effect.dice)}"></label>
                    <label>Режим<select data-effect-field="mode">${options([['normal', 'Обычный'], ['advantage', 'Преимущество'], ['disadvantage', 'Помеха']], effect.mode)}</select></label>
                    <label>Бросков<input type="number" min="0" max="999" data-effect-field="remaining" placeholder="∞" value="${effect.remaining ?? ''}"></label>
                </div>
            </div>`).join('') : '<div class="db-empty">Добавь особенности героя: талант к убеждению, ранение, благословение или усталость.</div>'}</div>`;
}

function historyView() {
    const history = context().chatMetadata?.[KEY]?.history || [];
    return `<div class="db-section-title"><h3>Броски этого чата</h3><span class="db-muted">Последние 50</span></div>
        <p class="db-hint">Здесь хранятся и неотправленные броски. Повторная генерация ответа не перебрасывает добавленную в пост кость.</p>
        ${history.length ? [...history].reverse().map(result => `<article class="db-history-item ${result.success ? 'db-success' : 'db-failure'}"><div class="db-section-title"><strong>${escape(result.actor)} · ${escape(result.checkName)}</strong><time>${escape(new Date(result.at).toLocaleString('ru-RU'))}</time></div><p>${escape(result.action)}</p><div class="db-section-title"><span>${escape(formula(result))}</span><strong>${escape(outcome(result))} · DC ${result.dc}</strong></div></article>`).join('') : '<div class="db-empty">Пока здесь тихо. Первый бросок начнёт историю.</div>'}`;
}

function resetForContext() {
    state.scope = chatScope();
    state.actor = '';
    state.action = '';
    state.result = null;
    if (dialog?.open) dialog.close();
}

function openPanel() {
    if (!hasChat()) return notify('Сначала открой чат с персонажем.', true);
    if (state.scope !== chatScope()) resetForContext();
    sheet();
    if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = 'dicebound-dialog';
        dialog.setAttribute('aria-label', 'Dicebound — проверки d20');
        dialog.addEventListener('click', event => {
            if (event.target === dialog) dialog.close();
            void handleClick(event).catch(error => { console.error('[Dicebound]', error); notify(error.message, true); });
        });
        dialog.addEventListener('input', onInput);
        dialog.addEventListener('change', onChange);
        document.body.append(dialog);
    }
    render();
    if (!dialog.open) dialog.showModal();
}

function invalidateResult() {
    state.result = null;
    const attach = dialog?.querySelector('[data-do="attach"]');
    if (attach) {
        attach.disabled = true;
        attach.textContent = 'Настройки изменились — брось снова';
    }
}

function onInput(event) {
    const field = event.target.dataset.field;
    if (field === 'action') state.action = event.target.value;
    // Other controls commit on change, so number inputs may be freely edited.
}

function onChange(event) {
    const element = event.target;
    const data = element.dataset;
    try {
        if (data.field) {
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
        else if (data.sheet === 'proficiency') current.proficiency = integer(element.value, 0, 10, 2);
        else if (data.ability) current.abilities[data.ability] = integer(element.value, 1, 30, 10);
        else if (data.skill) current.skills[data.skill] = integer(element.value, 0, 2);
        else if (data.effectField) {
            const effect = current.effects[Number(element.closest('[data-effect]').dataset.effect)];
            const key = data.effectField;
            if (key === 'dice') { parseDice(element.value); effect.dice = element.value.trim().toLowerCase(); }
            else if (key === 'enabled') effect.enabled = element.checked;
            else if (key === 'remaining') effect.remaining = element.value === '' ? null : integer(element.value, 0, 999);
            else if (key === 'bonus') effect.bonus = integer(element.value, -20, 20);
            else effect[key] = element.value;
        } else return;
        invalidateResult();
        saveSettings();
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
    if (button.dataset.tab) { state.tab = button.dataset.tab; render(); return; }
    if (button.dataset.dc) { state.dc = Number(button.dataset.dc); invalidateResult(); render(); return; }
    if (button.dataset.effectPreset != null) {
        addEffect(EFFECT_PRESETS[Number(button.dataset.effectPreset)]); return;
    }
    if (button.dataset.deleteEffect != null) {
        sheet().effects.splice(Number(button.dataset.deleteEffect), 1);
        invalidateResult(); saveSettings(); render(); return;
    }
    switch (button.dataset.do) {
        case 'close': dialog.close(); break;
        case 'from-post':
            state.action = postText().slice(0, 4000); invalidateResult(); render();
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
        case 'roll': await performRoll(); break;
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
    if (sheet().effects.length >= 40) return notify('В одном листе может быть до 40 эффектов.', true);
    sheet().effects.push({ ...structuredClone(template), id: uniqueId(), enabled: true });
    invalidateResult(); saveSettings(); render();
}

async function performRoll() {
    if (!hasChat() || state.scope !== chatScope()) throw new Error('Чат изменился. Открой Dicebound заново.');
    const action = state.action.trim() || postText().slice(0, 4000).trim();
    if (!action) throw new Error('Сначала опиши действие — в посте или в поле попытки.');
    const current = sheet();
    const result = {
        ...rollCheck({ sheet: current, check: state.check, dc: state.dc, mode: state.mode, situational: state.situational, criticals: settings().criticals, action }),
        id: uniqueId(), at: new Date().toISOString(),
    };
    const scope = state.scope;
    consumeEffects(current, result);
    saveSettings();
    state.action = action;
    state.result = result;
    const ctx = context();
    ctx.chatMetadata[KEY] ??= { history: [] };
    const history = ctx.chatMetadata[KEY].history || [];
    ctx.chatMetadata[KEY].history = [...history, result].slice(-50);
    render();
    const die = dialog.querySelector('.db-die');
    if (!globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches) die?.classList.add('db-die-rolling');
    try { await ctx.saveMetadata(); }
    catch (error) {
        console.error('[Dicebound] Cannot save journal', error);
        if (scope === chatScope()) notify('Бросок рассчитан, но журнал не удалось сохранить на сервере.', true);
    }
}

function attachToPost() {
    if (!state.result || state.scope !== chatScope()) throw new Error('Сначала сделай бросок в этом чате.');
    const input = document.querySelector('#send_textarea');
    if (!input) throw new Error('Не найдено поле ввода поста SillyTavern.');
    const text = postText().trim() ? input.value : state.result.action;
    input.value = attachResult(text, state.result);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    dialog.close();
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
        button.innerHTML = '<i class="fa-solid fa-dice-d20 extensionsMenuExtensionButton" aria-hidden="true"></i><span>Dicebound · Бросок d20</span>';
        button.addEventListener('click', openPanel);
        button.addEventListener('keydown', event => { if (['Enter', ' '].includes(event.key)) { event.preventDefault(); openPanel(); } });
        menu.append(button);
    }
    const container = document.querySelector('#extensions_settings2') || document.querySelector('#extensions_settings');
    if (container) {
        const block = document.createElement('div');
        block.className = 'dicebound-settings';
        block.innerHTML = '<b>Dicebound · Проверки d20</b><p>Листы героев, баффы и броски для твоей истории.</p><button type="button" class="menu_button">Открыть Dicebound</button>';
        block.querySelector('button').addEventListener('click', openPanel);
        container.append(block);
    }
    const ctx = context();
    const events = ctx.eventTypes || ctx.event_types;
    for (const name of ['CHAT_CHANGED', 'PERSONA_CHANGED']) {
        if (events[name]) ctx.eventSource.on(events[name], resetForContext);
    }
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
