import { animateDie } from './d20.js';
import { outcome, formula } from './engine.js';
import { htmlEscape as escape } from './result-format.js';

// One top-layer dialog, one immutable roll. Closing never rolls again or refunds charges.
export function showRoll(result, { animation = true } = {}) {
    const previousFocus = document.activeElement;
    const modal = document.createElement('dialog');
    modal.id = 'dicebound-roll-dialog';
    modal.setAttribute('aria-labelledby', 'db-roll-title');
    modal.innerHTML = `<header><span class="db-roll-brand">DICEBOUND / ПРОВЕРКА ДЕЙСТВИЯ</span><button type="button" class="db-roll-close" data-roll-close aria-label="Закрыть">×</button></header><h2 id="db-roll-title">${escape(result.checkName)}</h2><p class="db-roll-attempt">${escape(result.action)}</p><div class="db-roll-meta"><span>${escape(result.actor)}</span><span>Сложность <b>${result.dc}</b></span></div><div class="db-roll-dice ${result.d20.length === 2 ? 'db-roll-pair' : ''}">${result.d20.map(() => '<div class="db-roll-die"></div>').join('')}</div><div class="db-roll-reveal" role="status" aria-live="polite"><p class="db-roll-wait">Кости решают…</p></div><div class="db-roll-actions"><button type="button" data-roll-skip>Пропустить анимацию</button><button type="button" data-roll-back hidden>К проверке</button><button type="button" data-roll-attach class="db-roll-primary" disabled>Добавить в пост →</button></div><p class="db-roll-footnote">Бросок уже сохранён в журнале. Пост отправляешь ты.</p>`;
    document.body.append(modal);
    const skip = modal.querySelector('[data-roll-skip]');
    const attach = modal.querySelector('[data-roll-attach]');
    const back = modal.querySelector('[data-roll-back]');
    const dice = [];
    let revealed = 0, closed = false;
    let finish;
    const completion = new Promise(resolve => { finish = resolve; });
    function close(choice = 'back') {
        if (closed) return;
        closed = true;
        dice.forEach(die => die.destroy());
        if (modal.open) modal.close();
        modal.remove();
        if (previousFocus?.isConnected) previousFocus.focus();
        finish(choice);
    }
    function reveal() {
        if (++revealed !== result.d20.length || closed) return;
        modal.dataset.revealed = 'true';
        modal.dataset.outcome = result.success ? 'success' : 'failure';
        const selected = result.d20.indexOf(result.natural);
        [...modal.querySelectorAll('.db-roll-die')].forEach((node, index) => node.classList.add(index === selected ? 'db-roll-chosen' : 'db-roll-discarded'));
        modal.querySelector('.db-roll-reveal').innerHTML = `<h3>${escape(outcome(result))}</h3><div class="db-roll-total">${result.total}<span> / DC ${result.dc}</span></div><p>${escape(formula(result))}</p>${result.d20.length === 2 ? `<p>${result.mode === 'advantage' ? 'Преимущество · выбран лучший' : 'Помеха · выбран худший'}: ${result.natural}</p>` : ''}`;
        skip.hidden = true; attach.disabled = false; back.hidden = false;
    }
    skip.addEventListener('click', () => dice.forEach(die => die.reveal()));
    attach.addEventListener('click', () => close('attach'));
    back.addEventListener('click', () => close());
    modal.querySelector('[data-roll-close]').addEventListener('click', () => close());
    modal.addEventListener('cancel', event => { event.preventDefault(); close(); });
    modal.addEventListener('close', () => close());
    modal.addEventListener('click', event => { if (event.target === modal) close(); });
    try {
        modal.showModal();
        [...modal.querySelectorAll('.db-roll-die')].forEach((container, index) => dice.push(animateDie(container, result.d20[index], { enabled: animation, variant: index, onReveal: reveal })));
    } catch (error) { close(); throw error; }
    return { result: completion, close };
}
