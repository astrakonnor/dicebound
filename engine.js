// Pure game rules, shared by the extension and its tests. No SillyTavern imports.
import { CARD_START, CARD_END, resultCard } from './result-format.js';
export const ABILITIES = {
    str: 'Сила', dex: 'Ловкость', con: 'Телосложение',
    int: 'Интеллект', wis: 'Мудрость', cha: 'Харизма',
};

export const SKILLS = {
    athletics: ['Атлетика', 'str'],
    acrobatics: ['Акробатика', 'dex'],
    sleight: ['Ловкость рук', 'dex'],
    stealth: ['Скрытность', 'dex'],
    arcana: ['Магия', 'int'],
    history: ['История', 'int'],
    investigation: ['Расследование', 'int'],
    nature: ['Природа', 'int'],
    religion: ['Религия', 'int'],
    animal: ['Уход за животными', 'wis'],
    insight: ['Проницательность', 'wis'],
    medicine: ['Медицина', 'wis'],
    perception: ['Внимательность', 'wis'],
    survival: ['Выживание', 'wis'],
    deception: ['Обман', 'cha'],
    intimidation: ['Запугивание', 'cha'],
    performance: ['Выступление', 'cha'],
    persuasion: ['Убеждение', 'cha'],
};

export const CLASSES = {
    barbarian: 'Варвар', bard: 'Бард', cleric: 'Жрец', druid: 'Друид', fighter: 'Воин',
    monk: 'Монах', paladin: 'Паладин', ranger: 'Следопыт', rogue: 'Плут', sorcerer: 'Чародей',
    warlock: 'Колдун', wizard: 'Волшебник', artificer: 'Изобретатель',
};

export const EFFECT_PRESETS = [
    { name: 'Наставление', target: 'all', bonus: 0, dice: '1d4', mode: 'normal', remaining: 1 },
    { name: 'Вдохновение', target: 'all', bonus: 0, dice: '1d6', mode: 'normal', remaining: 1 },
    { name: 'Ранение', target: 'ability:str', bonus: -2, dice: '', mode: 'normal', remaining: null },
    { name: 'Испуг', target: 'all', bonus: 0, dice: '', mode: 'disadvantage', remaining: null },
    { name: 'Помощь союзника', target: 'all', bonus: 0, dice: '', mode: 'advantage', remaining: 1 },
];

export function integer(value, min, max, fallback = min) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.trunc(n))) : fallback;
}

export function modifier(score) {
    return Math.floor((score - 10) / 2);
}

export function signed(n) {
    return n >= 0 ? `+${n}` : String(n);
}

export function newSheet(name = 'Мой герой', preset = 'custom') {
    const sheet = {
        name, classId: '', classReason: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
        proficiency: 2, skills: {}, effects: [],
    };
    const builds = {
        warrior: [{ str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }, ['athletics', 'intimidation']],
        rogue: [{ str: 8, dex: 16, con: 12, int: 14, wis: 12, cha: 14 }, ['stealth', 'sleight', 'deception', 'acrobatics']],
        mage: [{ str: 8, dex: 12, con: 14, int: 16, wis: 14, cha: 10 }, ['arcana', 'investigation', 'history']],
        bard: [{ str: 8, dex: 14, con: 12, int: 12, wis: 10, cha: 16 }, ['persuasion', 'performance', 'deception']],
    };
    if (builds[preset]) {
        sheet.classId = { warrior: 'fighter', rogue: 'rogue', mage: 'wizard', bard: 'bard' }[preset];
        sheet.abilities = builds[preset][0];
        for (const skill of builds[preset][1]) sheet.skills[skill] = 1;
    }
    return sheet;
}

export function parseDice(expression) {
    if (!expression?.trim()) return null;
    const match = /^([+-]?)([1-4])d(4|6|8|10|12|20)$/i.exec(expression.trim());
    if (!match) throw new Error('Кость эффекта: от 1d4 до 4d20, например 1d4 или -1d6.');
    return { sign: match[1] === '-' ? -1 : 1, count: Number(match[2]), sides: Number(match[3]) };
}

export function normalizeSheet(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Неверный формат листа.');
    const sheet = newSheet(String(input.name || 'Мой герой').slice(0, 100));
    sheet.classId = Object.hasOwn(CLASSES, input.classId) ? input.classId : '';
    sheet.classReason = String(input.classReason || '').slice(0, 1800);
    for (const key of Object.keys(ABILITIES)) sheet.abilities[key] = integer(input.abilities?.[key] ?? 10, 1, 30, 10);
    sheet.proficiency = integer(input.proficiency ?? 2, 0, 10, 2);
    for (const key of Object.keys(SKILLS)) sheet.skills[key] = integer(input.skills?.[key] ?? 0, 0, 2);
    sheet.effects = (Array.isArray(input.effects) ? input.effects : []).slice(0, 40).map((effect, index) => {
        if (!effect || typeof effect !== 'object') throw new Error('Неверный формат эффекта.');
        const dice = String(effect.dice || '').trim().toLowerCase();
        parseDice(dice);
        return {
            id: typeof effect.id === 'string' ? effect.id.slice(0, 100) : `effect-${index}`,
            origin: effect.origin === 'ai-lore' ? 'ai-lore' : effect.origin === 'ai-scene' ? 'ai-scene' : 'manual',
            evidence: typeof effect.evidence === 'object' && effect.evidence ? { ref: String(effect.evidence.ref || ''), quote: String(effect.evidence.quote || '').slice(0, 1200) } : null,
            reason: String(effect.reason || '').slice(0, 1800),
            condition: String(effect.condition || '').slice(0, 400),
            applicable: effect.applicable !== false,
            removed: effect.removed === true,
            name: String(effect.name || 'Эффект').slice(0, 100),
            target: validTarget(effect.target) ? effect.target : 'all',
            bonus: integer(effect.bonus ?? 0, -20, 20), dice,
            mode: ['advantage', 'disadvantage'].includes(effect.mode) ? effect.mode : 'normal',
            remaining: effect.remaining == null ? null : integer(effect.remaining, 0, 999),
            enabled: effect.enabled !== false,
        };
    });
    return sheet;
}

function validTarget(target) {
    return target === 'all' || (target?.startsWith('ability:') && Object.hasOwn(ABILITIES, target.slice(8)))
        || (target?.startsWith('skill:') && Object.hasOwn(SKILLS, target.slice(6)));
}

export function checkInfo(check) {
    if (Object.hasOwn(SKILLS, check)) return { name: SKILLS[check][0], ability: SKILLS[check][1], skill: check };
    if (Object.hasOwn(ABILITIES, check)) return { name: ABILITIES[check], ability: check, skill: null };
    throw new Error('Выбери существующий навык или характеристику.');
}

export function effectMatches(effect, info) {
    return effect.enabled !== false && effect.applicable !== false && (effect.remaining == null || effect.remaining > 0)
        && (effect.target === 'all' || effect.target === `ability:${info.ability}` || effect.target === `skill:${info.skill}`);
}

// Rejection sampling avoids modulo bias; dice are rolled locally, never by the LLM.
export function rollDie(sides) {
    if (!Number.isInteger(sides) || sides < 2 || sides > 100) throw new Error('Некорректная кость.');
    const buffer = new Uint32Array(1);
    const ceiling = Math.floor(0x100000000 / sides) * sides;
    do { globalThis.crypto.getRandomValues(buffer); } while (buffer[0] >= ceiling);
    return buffer[0] % sides + 1;
}

export function rollCheck({ sheet: source, check, dc = 15, mode = 'normal', situational = 0, criticals = true, action = '' }, die = rollDie) {
    const sheet = normalizeSheet(source);
    const info = checkInfo(check);
    const effects = sheet.effects.filter(effect => effectMatches(effect, info));
    const advantage = mode === 'advantage' || effects.some(effect => effect.mode === 'advantage');
    const disadvantage = mode === 'disadvantage' || effects.some(effect => effect.mode === 'disadvantage');
    const resolvedMode = advantage === disadvantage ? 'normal' : advantage ? 'advantage' : 'disadvantage';
    const d20 = [die(20)];
    if (resolvedMode !== 'normal') d20.push(die(20));
    const natural = resolvedMode === 'disadvantage' ? Math.min(...d20) : Math.max(...d20);
    const parts = [
        { label: ABILITIES[info.ability], value: modifier(sheet.abilities[info.ability]) },
    ];
    const training = info.skill ? sheet.skills[info.skill] : 0;
    if (training) parts.push({ label: training === 2 ? 'Компетентность' : 'Владение', value: training * sheet.proficiency });
    if (situational) parts.push({ label: 'Обстоятельства', value: integer(situational, -20, 20) });
    for (const effect of effects) {
        if (effect.bonus) parts.push({ label: effect.name, value: effect.bonus });
        const spec = parseDice(effect.dice);
        if (spec) {
            const dice = Array.from({ length: spec.count }, () => die(spec.sides));
            parts.push({ label: `${effect.name} (${effect.dice}: ${dice.join(', ')})`, value: spec.sign * dice.reduce((a, b) => a + b, 0) });
        }
    }
    const total = natural + parts.reduce((sum, part) => sum + part.value, 0);
    const difficulty = integer(dc, 1, 40, 15);
    const critical = criticals && natural === 20 ? 'success' : criticals && natural === 1 ? 'failure' : null;
    const success = critical ? critical === 'success' : total >= difficulty;
    return {
        actor: sheet.name, action: String(action).trim().slice(0, 4000), check, checkName: info.name,
        dc: difficulty, mode: resolvedMode, d20, natural, parts, total, success, critical,
        effects: effects.map(effect => ({ name: effect.name, mode: effect.mode })),
        // Indexes refer to the source sheet, so UI IDs need not survive normalization.
        consumedIndexes: sheet.effects.flatMap((effect, index) => effectMatches(effect, info) && effect.remaining != null ? [index] : []),
    };
}

export function consumeEffects(sheet, result) {
    for (const index of result.consumedIndexes) {
        const effect = sheet.effects[index];
        if (effect && effect.remaining != null) effect.remaining = Math.max(0, effect.remaining - 1);
    }
}

export function outcome(result) {
    if (result.critical === 'success') return 'Критический успех';
    if (result.critical === 'failure') return 'Критический провал';
    return result.success ? 'Успех' : 'Провал';
}

export function formula(result) {
    return `${result.natural} ${result.parts.map(part => `${signed(part.value)} [${part.label}]`).join(' ')} = ${result.total}`;
}

export const NOTE_START = '[Dicebound — проверка]';
export const NOTE_END = '[/Dicebound]';

export function resultNote(result) {
    const raw = rawResultNote(result);
    return resultCard({ actor: result.actor, action: result.action, checkName: result.checkName, total: result.total, dc: result.dc,
        status: outcome(result), rolls: `${result.d20.join(' и ')} · выбран ${result.natural}`, formula: formula(result),
        effects: result.effects.map(effect => effect.name).join(', '), reason: result.adjudication?.reason,
        consequence: result.adjudication ? (result.success ? result.adjudication.success : result.adjudication.failure) : '' }, raw);
}

export function rawResultNote(result) {
    const mode = { normal: 'обычный', advantage: 'преимущество', disadvantage: 'помеха' }[result.mode];
    return [
        NOTE_START,
        `Действующий персонаж: ${result.actor}`,
        `Попытка: ${result.action}`,
        `Проверка: ${result.checkName}; сложность: ${result.dc}; режим: ${mode}.`,
        `d20: ${result.d20.join(', ')}; выбран: ${result.natural}. ${formula(result)}.`,
        result.effects.length ? `Эффекты: ${result.effects.map(effect => effect.name).join(', ')}.` : '',
        `Итог: ${outcome(result)}.`,
        result.adjudication ? `Обоснование проверки: ${result.adjudication.reason}\nОжидаемое последствие: ${result.success ? result.adjudication.success : result.adjudication.failure}` : '',
        'Указание ведущему: это уже рассчитанный результат только указанной попытки. Учитывай его в следующем ответе: опиши последствия успеха или провала в рамках сцены. Не перебрасывай кость, не меняй результат и не распространяй его на другие действия. Попытка в посте не означает гарантированный успех. Не придумывай новые решения и реплики за игрока. Критический успех не делает невозможное возможным.',
        NOTE_END,
    ].filter(Boolean).join('\n');
}

export function stripResultNote(text) {
    // Only replace our trailing note; never erase other parts of the user's post.
    let value = String(text);
    const start = value.lastIndexOf(CARD_START);
    if (start >= 0 && value.trimEnd().endsWith(CARD_END)) value = value.slice(0, start);
    return value.replace(/\n*\[Dicebound — проверка\]\n[\s\S]*?\[\/Dicebound\]\s*$/u, '').trimEnd();
}

export function attachResult(text, result) {
    return `${stripResultNote(text)}\n\n${resultNote(result)}`.trimStart();
}

export function suggestCheck(text) {
    const rules = [
        ['stealth', /крад|прокра|скрыт|спрят|незамет|stealth|sneak|hide/iu],
        ['sleight', /замок|отмыч|карман|украсть|стащить|lockpick|pickpocket/iu],
        ['persuasion', /убеж|убед|уговор|договор|persuad|convince/iu],
        ['intimidation', /запуг|припуг|угрож|пригроз|intimidat|threaten/iu],
        ['deception', /обман|соврать|лгать|ложь|deceiv|lying/iu],
        ['insight', /намерен|искрен|врёт|врет|раскус|insight/iu],
        ['medicine', /леч|рану|раны|перевяз|исцел|medicine|heal/iu],
        ['arcana', /заклин|магич|руны|ритуал|arcana|spell/iu],
        ['athletics', /поднят|подним|выбить|вылом|караб|перепрыг|athletics|climb/iu],
        ['acrobatics', /сальто|равновес|уклон|акробат|acrobat|dodge/iu],
        ['investigation', /расслед|улики|обыск|изуч|investigat|search/iu],
        ['perception', /осмотр|прислуш|замет|всматр|perception|listen/iu],
        ['survival', /следы|выслеж|выжив|survival|track/iu],
        ['performance', /спеть|песн|танц|выступ|perform|sing/iu],
        ['animal', /звер|животн|лошад|animal|horse/iu],
        ['religion', /божеств|молитв|религи|religion|prayer/iu],
        ['history', /истори|летопис|древн|history|ancient/iu],
        ['nature', /растени|гриб|природ|nature|plant/iu],
    ];
    return rules.find(([, pattern]) => pattern.test(text))?.[0] ?? null;
}
