const test = require('node:test');
const assert = require('node:assert');
const { buildVarietyContext, planPairings, noteTemplate, pickTemplate, pairKey } = require('./pairing');

const g = (p1, p2, template, day) => ({
    p1_id: p1, p2_id: p2, template_id: template, created_at: `2026-11-${String(day).padStart(2, '0')}T00:00:00Z`,
});
const slotsFor = caps => Object.entries(caps).flatMap(([id, n]) => Array(n).fill(id));
// Small seeded RNG so random tie-breaks are repeatable.
const rng = seed => () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const keys = pairs => pairs.map(([a, b]) => pairKey(a, b));

test('never pairs the same two players twice in one round', () => {
    for (let seed = 1; seed <= 300; seed++) {
        const caps = { A: 3, B: 2, C: 1, D: 1, E: 1 };
        const { pairs } = planPairings(slotsFor(caps), {}, buildVarietyContext(), { random: rng(seed) });
        assert.strictEqual(new Set(keys(pairs)).size, pairs.length, `seed ${seed}`);
    }
});

test('plans ahead so busy players are not left only with each other', () => {
    // A random slot-by-slot pairer often ends with A and B holding the last slots.
    for (let seed = 1; seed <= 300; seed++) {
        const caps = { A: 3, B: 2, C: 1, D: 1, E: 1 };
        const { pairs, leftover } = planPairings(slotsFor(caps), {}, buildVarietyContext(), { random: rng(seed) });
        assert.strictEqual(pairs.length, 4, `seed ${seed}: all 8 slots filled`);
        assert.deepStrictEqual(leftover, [], `seed ${seed}`);
    }
});

test('repairs a player left with several open slots by splitting an earlier pair', () => {
    const ctx = buildVarietyContext();
    const { pairs, leftover } = planPairings(['X', 'X', 'A', 'B'], {}, ctx, { random: rng(7) });
    assert.deepStrictEqual(keys(pairs).sort(), [pairKey('X', 'A'), pairKey('X', 'B')].sort());
    assert.deepStrictEqual(leftover, []);
});

test('never makes a second game with someone you already have an open game with', () => {
    const ctx = buildVarietyContext([], [g('A', 'B', 1, 20)]);
    const { pairs, leftover } = planPairings(['A', 'B'], {}, ctx);
    assert.deepStrictEqual(pairs, []);
    assert.deepStrictEqual(leftover.sort(), ['A', 'B']);
});

test('leaves a slot empty rather than repeat a pair when nothing else works', () => {
    const { pairs, leftover } = planPairings(['A', 'A', 'B', 'B'], {}, buildVarietyContext());
    assert.strictEqual(pairs.length, 1);
    assert.deepStrictEqual(leftover.sort(), ['A', 'B']);
});

test('keeps the original last-opponent rule', () => {
    const { pairs } = planPairings(['A', 'B'], { A: { last_opponent: 'B' } }, buildVarietyContext());
    assert.deepStrictEqual(pairs, []);
});

test('prefers opponents not faced recently, but still fills the slot', () => {
    const ctx = buildVarietyContext([g('A', 'B', 1, 10), g('C', 'D', 1, 11)], []);
    const { pairs } = planPairings(['A', 'B', 'C', 'D'], {}, ctx, { random: rng(3) });
    assert.deepStrictEqual(keys(pairs).sort().join(), [pairKey('A', 'C'), pairKey('B', 'D')].sort().join()) ;
    const alone = planPairings(['A', 'B'], {}, ctx);
    assert.strictEqual(alone.pairs.length, 1, 'recent opponent allowed when it is the only option');
});

test('caller rule restricts pairings (active vs inactive leftovers)', () => {
    const active = new Set(['A', 'B']);
    const { pairs } = planPairings(['A', 'B', 'X', 'Y'], {}, buildVarietyContext(), {
        canPair: (a, b) => active.has(a) !== active.has(b), random: rng(5),
    });
    assert.strictEqual(pairs.length, 2);
    for (const [a, b] of pairs) assert.notStrictEqual(active.has(a), active.has(b));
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
