import test from 'node:test';
import assert from 'node:assert/strict';
import { newSheet, rollCheck, resultNote, rawResultNote, attachResult, stripResultNote } from '../engine.js';
import { legacyCard } from '../result-format.js';
import { projectedFaces } from '../d20.js';

test('Card escapes story HTML and keeps the model instruction hidden', () => {
    const result = rollCheck({ sheet: newSheet('<img src=x onerror=alert(1)>'), check: 'persuasion', action: '</div><script>bad()</script>\nAttempt' }, () => 12);
    const note = resultNote(result);
    assert.ok(!note.includes('<script>'));
    assert.ok(!note.includes('<img'));
    assert.ok(note.includes('&lt;script&gt;'));
    assert.match(note, /<details class="db-message-details">/);
    assert.match(note, /hidden aria-hidden="true" style="display:none"/);
    assert.match(note, /Указание ведущему/);
    assert.equal(stripResultNote(attachResult('My post', result)), 'My post');
});

test('Old notes upgrade to a card, and adding a roll replaces the old trailing note', () => {
    const result = rollCheck({ sheet: newSheet('Элира'), check: 'persuasion', dc: 15, action: 'Убеждаю стражника' }, () => 18);
    const old = rawResultNote(result);
    const upgraded = legacyCard(old);
    assert.match(upgraded, /db-message-success/);
    assert.match(upgraded, /db-message-score">18/);
    assert.match(upgraded, /DC 15/);
    const attached = attachResult(`Текст поста\n\n${old}`, result);
    assert.equal(stripResultNote(attached), 'Текст поста');
    assert.equal(attached.split('[Dicebound — проверка]').length - 1, 1);
    assert.equal(stripResultNote(`${old}\nПродолжение`), `${old}\nПродолжение`);
});

test('Every animated d20 keeps 20 distinct labels and lands on the actual natural result', () => {
    for (let value = 1; value <= 20; value++) {
        for (const progress of [0, .2, .5, .9, 1]) {
            const faces = projectedFaces(value, progress);
            assert.equal(faces.length, 20);
            assert.equal(new Set(faces.map(face => face.number)).size, 20);
            assert.ok(faces.every(face => face.position.every(Number.isFinite)));
            if (progress === 1) {
                const selected = faces.find(face => face.selected);
                assert.equal(selected.number, value);
                assert.ok(selected.visible && selected.labelVisible);
                assert.ok(Math.abs(selected.position[0] - 120) < .001);
                assert.ok(Math.abs(selected.position[1] - 120) < .001);
            }
        }
    }
});
