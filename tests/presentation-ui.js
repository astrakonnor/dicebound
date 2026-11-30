import { newSheet, rollCheck, rawResultNote, resultNote, attachResult } from '../engine.js';
import { decorateResultMessages } from '../result-format.js';
import { showRoll } from '../roll-view.js';

// Browser-only checks for actual DOM, focus/closing and presentation; no LLM calls.
export async function runPresentationTests() {
    const results = [];
    const record = (name, ok) => { if (!ok) throw new Error(name); results.push({ name, ok: true }); };
    const host = document.createElement('section');
    document.body.append(host);
    let view;
    try {
        const values = [3, 18];
        const result = rollCheck({ sheet: newSheet('Элира'), check: 'persuasion', mode: 'advantage', dc: 15, action: 'Пытаюсь убедить стражника' }, () => values.shift());
        view = showRoll(result);
        const modal = document.querySelector('#dicebound-roll-dialog');
        record('Roll opens in the top layer with two dice and unavailable attachment during animation', modal.matches(':modal') && modal.querySelectorAll('.db-die').length === 2 && modal.querySelector('[data-roll-attach]').disabled);
        modal.querySelector('[data-roll-skip]').click();
        record('Skip reveals the real selected die without rerolling', modal.dataset.revealed === 'true' && modal.querySelector('.db-roll-chosen').dataset.result === '18' && modal.querySelector('.db-roll-discarded').dataset.result === '3' && result.natural === 18);
        modal.querySelector('[data-roll-attach]').click();
        record('Attachment choice closes and removes the roll dialog', await view.result === 'attach' && !document.querySelector('#dicebound-roll-dialog'));
        view = showRoll(result);
        document.querySelector('#dicebound-roll-dialog').dispatchEvent(new Event('cancel', { cancelable: true }));
        record('Escape during animation closes cleanly and retains the same roll', await view.result === 'back' && !document.querySelector('.db-dice-flight') && result.natural === 18);
        view = showRoll(result, { animation: false });
        record('Disabled animation reveals immediately', document.querySelector('#dicebound-roll-dialog').dataset.revealed === 'true');
        view.close(); await view.result;

        host.innerHTML = `<article mesid="0"><div class="mes_text"><p><em>Текст поста</em></p><p></p></div></article>`;
        const box = host.querySelector('.mes_text');
        const raw = rawResultNote(result);
        const p = box.querySelector('p:last-child');
        // Markdown often splits the old note across text nodes and line breaks.
        for (const line of raw.split('\n')) { p.append(document.createTextNode(line), document.createElement('br')); }
        const chat = [{ mes: `Текст поста\n\n${raw}` }];
        const saved = chat[0].mes;
        record('Legacy note becomes one card without changing saved chat or surrounding emphasis', decorateResultMessages(host, chat) === 1 && box.querySelector('.dicebound-message') && box.querySelector('em').textContent === 'Текст поста' && saved === chat[0].mes);
        record('Repeated render does not duplicate cards', decorateResultMessages(host, chat) === 0 && box.querySelectorAll('.dicebound-message').length === 1);
        record('Instruction is hidden and calculation starts collapsed', getComputedStyle(box.querySelector('.db-message-instruction')).display === 'none' && !box.querySelector('details').open && !box.innerText.includes('Указание ведущему'));
        box.querySelector('summary').click();
        record('Calculation expands on demand', box.querySelector('details').open && box.innerText.includes('18'));
        box.textContent = attachResult('Текст поста', result);
        chat[0].mes = box.textContent;
        record('ST encoded HTML mode also displays a card instead of raw markup', decorateResultMessages(host, chat) === 1 && box.querySelectorAll('.dicebound-message').length === 1 && !box.innerText.includes('<div') && !box.innerText.includes('Указание ведущему'));
        box.innerHTML = resultNote({ ...result, action: '<img src=x onerror="alert(1)"> & «слова»' });
        record('Story HTML stays text inside a rendered card', !box.querySelector('img') && box.querySelector('.db-message-attempt').textContent.includes('<img'));
        if (globalThis.showdown && globalThis.DOMPurify) {
            const converter = new showdown.Converter({ simpleLineBreaks: true, tables: true });
            box.innerHTML = DOMPurify.sanitize(converter.makeHtml(attachResult('**Текст поста**', result)));
            record('Showdown and DOMPurify preserve the card, collapsed details and hidden instruction', box.querySelectorAll('.dicebound-message').length === 1 && box.querySelector('details') && !box.querySelector('details').open && !box.innerText.includes('Указание ведущему') && box.querySelector('strong').textContent === 'Текст поста');
        }
    } catch (error) { results.push({ ok: false, error: error.message }); }
    finally { view?.close(); host.remove(); }
    return results;
}
