const test = require('node:test');
const assert = require('node:assert');
const {
    buildVarietyContext, pickOpponentIndex, notePairing, noteTemplate, pickTemplate,
} = require('./pairing');

const g = (p1, p2, template, day) => ({
    p1_id: p1, p2_id: p2, template_id: template, created_at: `2026-11-${String(day).padStart(2, '0')}T00:00:00Z`,
});

test('avoids a second open game with the same opponent whenever anyone else is free', () => {
    const ctx = buildVarietyContext([g('A', 'C', 1, 25)], [g('A', 'B', 1, 20)]);
    assert.strictEqual(pickOpponentIndex('A', ['B', 'C'], {}, ctx), 1, 'recent C beats open-game B');
    assert.strictEqual(pickOpponentIndex('A', ['B'], {}, ctx), 0, 'B only when nobody else is left');
});

test('a pairing made earlier in the same run counts as an open game', () => {
    const ctx = buildVarietyContext([], []);
    notePairing(ctx, 'A', 'B');
    assert.strictEqual(pickOpponentIndex('A', ['B', 'D'], {}, ctx), 1);
});

test('keeps the original last-opponent rule', () => {
    const ctx = buildVarietyContext([], []);
    assert.strictEqual(pickOpponentIndex('A', ['B'], { A: { last_opponent: 'B' } }, ctx), -1);
});

test('prefers an opponent not faced recently, but falls back rather than skip', () => {
    const ctx = buildVarietyContext([g('A', 'B', 1, 10)], []);
    assert.strictEqual(pickOpponentIndex('A', ['C', 'B'], {}, ctx), 0, 'picks C over recent B');
    assert.strictEqual(pickOpponentIndex('A', ['B'], {}, ctx), 0, 'B still allowed when alone');
});

test('only the last few opponents count as recent', () => {
    const history = [g('A', 'B', 1, 1), g('A', 'C', 1, 2), g('A', 'D', 1, 3), g('A', 'E', 1, 4)];
    const ctx = buildVarietyContext(history, []);
    assert.strictEqual(pickOpponentIndex('A', ['C', 'B'], {}, ctx), 1, 'B dropped out of the window');
});

test('picks a map neither player played recently', () => {
    const templates = [{ id: 1 }, { id: 2 }, { id: 3 }];
    const ctx = buildVarietyContext([g('A', 'X', 1, 1), g('B', 'Y', 2, 2)], []);
    for (let i = 0; i < 20; i++) {
        assert.strictEqual(pickTemplate('A', 'B', templates, ctx).id, 3);
    }
});

test('relaxes map rule when every map was played recently', () => {
    const templates = [{ id: 1 }, { id: 2 }];
    const ctx = buildVarietyContext([g('A', 'X', 1, 1), g('B', 'Y', 2, 2), g('A', 'Z', 2, 3)], []);
    assert.strictEqual(pickTemplate('A', 'B', templates, ctx).id, 1, 'B has not played 1');
    noteTemplate(ctx, 'A', 'B', 1);
    assert.ok([1, 2].includes(pickTemplate('A', 'B', templates, ctx).id), 'falls back to full pool');
});

test('template ids compare across number and string', () => {
    const ctx = buildVarietyContext([g('A', 'X', '7', 1)], []);
    assert.strictEqual(pickTemplate('A', 'B', [{ id: 7 }, { id: 8 }], ctx).id, 8);
});
