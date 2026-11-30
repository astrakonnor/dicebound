// Message presentation is separate from game rules. All story/model text is escaped.
export const CARD_START = '<!-- dicebound-result:start -->';
export const CARD_END = '<!-- dicebound-result:end -->';
export const htmlEscape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const lines = value => htmlEscape(value).replace(/\r?\n/g, '<br>');

export function resultCard(data, instruction = '') {
    const success = /успех/i.test(data.status);
    const failure = /провал/i.test(data.status);
    const tone = success ? 'success' : failure ? 'failure' : 'neutral';
    const score = data.total !== '' && data.total != null ? `<strong class="db-message-score">${htmlEscape(data.total)}<small> / DC ${htmlEscape(data.dc)}</small></strong>` : '';
    const detail = (label, value) => value ? `<p><b>${label}</b> ${lines(value)}</p>` : '';
    // One HTML block, without blank lines: ST's Markdown converter must not split it.
    return `${CARD_START}<div class="dicebound-message db-message-${tone}"><div class="db-message-heading"><span class="db-message-icon" aria-hidden="true">◇</span><div><span class="db-message-brand">DICEBOUND · ${htmlEscape(data.checkName || 'Проверка d20')}</span><strong class="db-message-status">${htmlEscape(data.status || 'Проверка выполнена')}</strong></div>${score}</div><p class="db-message-actor">${htmlEscape(data.actor)}</p><p class="db-message-attempt">${lines(data.action)}</p><details class="db-message-details"><summary>Расчёт и подробности</summary>${detail('Бросок:', data.rolls)}${detail('Расчёт:', data.formula)}${detail('Эффекты:', data.effects)}${detail('Обоснование:', data.reason)}${detail('Последствие:', data.consequence)}</details><span class="db-message-instruction" hidden aria-hidden="true" style="display:none">${lines(instruction)}</span></div>${CARD_END}`;
}

const legacyPattern = /\[Dicebound — проверка\]\s*[\s\S]*?\[\/Dicebound\]/u;
export function legacyNote(text) {
    return String(text || '').match(legacyPattern)?.[0] || '';
}

export function legacyCard(note) {
    const labels = ['Действующий персонаж', 'Попытка', 'Проверка', 'd20', 'Эффекты', 'Итог', 'Обоснование проверки', 'Ожидаемое последствие', 'Указание ведущему'];
    const data = {};
    const pattern = new RegExp(`(${labels.join('|')}):\\s*([\\s\\S]*?)(?=(?:${labels.join('|')}):|\\[\\/Dicebound\\]|$)`, 'g');
    for (const [, key, value] of note.matchAll(pattern)) data[key] = value.trim();
    const check = data['Проверка'] || '';
    const dc = check.match(/сложность:\s*(\d+)/)?.[1] || '?';
    const total = data.d20?.match(/=\s*(-?\d+)\.?\s*$/)?.[1] ?? '';
    return resultCard({ actor: data['Действующий персонаж'], action: data['Попытка'], checkName: check.split(';')[0], dc, total,
        status: (data['Итог'] || '').replace(/\.$/, ''), rolls: data.d20, effects: data['Эффекты'], reason: data['Обоснование проверки'], consequence: data['Ожидаемое последствие'] }, note);
}

// Upgrade displayed legacy/escaped blocks, preserving message data and surrounding HTML.
export function decorateResultMessages(root, chat = []) {
    let count = 0;
    for (const box of root.querySelectorAll('.mes_text')) {
        if (box.querySelector('.dicebound-message') || box.querySelector('textarea')) continue;
        const text = box.textContent;
        // ST's “encode HTML tags” option can display even new cards as literal markup.
        const encoded = text.includes(CARD_START);
        const opening = encoded ? CARD_START : '[Dicebound — проверка]';
        const closing = encoded ? CARD_END : '[/Dicebound]';
        const start = text.indexOf(opening);
        const endMarker = text.indexOf(closing, start);
        if (start < 0 || endMarker < 0) continue;
        const end = endMarker + closing.length;
        if (text.slice(end).trim()) continue;
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        let offset = 0, foundStart = false, foundEnd = false;
        while (walker.nextNode()) {
            const node = walker.currentNode;
            const next = offset + node.textContent.length;
            if (!foundStart && start >= offset && start < next) { range.setStart(node, start - offset); foundStart = true; }
            if (foundStart && end > offset && end <= next) { range.setEnd(node, end - offset); foundEnd = true; break; }
            offset = next;
        }
        if (!foundEnd) continue;
        const id = box.closest('[mesid]')?.getAttribute('mesid');
        let note = legacyNote(id == null ? '' : chat[Number(id)]?.mes) || legacyNote(range.toString());
        if (encoded) note = note.replace(/<br\s*\/?\s*>/gi, '\n').replace(/&(amp|lt|gt|quot|#39);/g, (_, entity) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[entity]);
        const holder = document.createElement('div');
        holder.innerHTML = legacyCard(note);
        const card = holder.querySelector('.dicebound-message');
        range.deleteContents(); range.insertNode(card);
        count++;
    }
    return count;
}
