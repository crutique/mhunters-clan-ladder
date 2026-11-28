// Pairing and variety rules for the matchmaker.
// A round is planned as a whole: the busiest players are paired first, then
// leftovers are repaired by swapping partners with earlier pairs.
// Never allowed: yourself, your last opponent, or a second game with someone
// you already have an open game with (or are paired with this round).
// Preferred: opponents from neither player's last few games, and maps neither
// player played recently.

const RECENT_OPPONENTS = 3; // opponents from a player's last N games are avoided
const RECENT_MAPS = 5; // templates from a player's last N games are avoided

const pairKey = (a, b) => [String(a), String(b)].sort().join('|');

function gameTime(g) {
    const t = new Date(g.created_at || g.finished_at || 0).getTime();
    return Number.isNaN(t) ? 0 : t;
}

// Build per-player recent opponents/templates from open games plus history.
function buildVarietyContext(history = [], activeGames = [], opts = {}) {
    const nOpp = opts.recentOpponents ?? RECENT_OPPONENTS;
    const nMap = opts.recentMaps ?? RECENT_MAPS;
    const games = [...activeGames, ...history]
        .filter(g => g && g.p1_id && g.p2_id)
        .sort((a, b) => gameTime(b) - gameTime(a));

    const opponents = new Map();
    const maps = new Map();
    const push = (map, id, value, limit) => {
        const key = String(id);
        if (!map.has(key)) map.set(key, []);
        const list = map.get(key);
        if (list.length < limit) list.push(String(value));
    };
    for (const g of games) {
        push(opponents, g.p1_id, g.p2_id, nOpp);
        push(opponents, g.p2_id, g.p1_id, nOpp);
        if (g.template_id != null) {
            push(maps, g.p1_id, g.template_id, nMap);
            push(maps, g.p2_id, g.template_id, nMap);
        }
    }
    const openPairs = new Set(activeGames.filter(g => g.p1_id && g.p2_id).map(g => pairKey(g.p1_id, g.p2_id)));
    return { opponents, maps, openPairs };
}

function recentlyFaced(ctx, a, b) {
    return (ctx.opponents.get(String(a)) || []).includes(String(b)) ||
        (ctx.opponents.get(String(b)) || []).includes(String(a));
}

function wereLastOpponents(players, a, b) {
    const p1 = players[a];
    const p2 = players[b];
    return (p1 && String(p1.last_opponent) === String(b)) ||
        (p2 && String(p2.last_opponent) === String(a));
}

const BLOCKED = Infinity;
const RECENT_COST = 1;

// Cost of pairing a with b before counting this round's other pairs.
function baseCost(players, ctx, a, b) {
    if (String(a) === String(b)) return BLOCKED;
    if (wereLastOpponents(players, a, b)) return BLOCKED;
    if (ctx.openPairs.has(pairKey(a, b))) return BLOCKED;
    return recentlyFaced(ctx, a, b) ? RECENT_COST : 0;
}

function shuffled(list, random) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

// Plan a round. `slots` lists a player id once per open slot.
// `canPair(a, b)` adds a caller rule (e.g. one active and one inactive).
// Returns { pairs, leftover } where leftover lists unfilled slots.
function planPairings(slots, players, ctx, opts = {}) {
    const random = opts.random || Math.random;
    const canPair = opts.canPair || (() => true);
    const remaining = new Map();
    for (const id of slots) remaining.set(String(id), (remaining.get(String(id)) || 0) + 1);

    const pairs = [];
    const inRound = new Set();
    const cost = (a, b) => {
        if (!canPair(a, b)) return BLOCKED;
        if (inRound.has(pairKey(a, b))) return BLOCKED;
        return baseCost(players, ctx, a, b);
    };
    const add = (a, b) => {
        pairs.push([a, b]); inRound.add(pairKey(a, b));
        remaining.set(a, remaining.get(a) - 1); remaining.set(b, remaining.get(b) - 1);
    };
    const remove = (i) => {
        const [a, b] = pairs.splice(i, 1)[0]; inRound.delete(pairKey(a, b));
        remaining.set(a, remaining.get(a) + 1); remaining.set(b, remaining.get(b) + 1);
    };
    const open = () => shuffled([...remaining].filter(([, n]) => n > 0).map(([id]) => id), random);

    // 1. Greedy: busiest player first, paired with the cheapest, busiest opponent.
    const stuck = new Set();
    for (;;) {
        const ids = open().filter(id => !stuck.has(id)).sort((x, y) => remaining.get(y) - remaining.get(x));
        if (ids.length < 2) break;
        const x = ids[0];
        let best = null;
        for (const y of ids.slice(1)) {
            const c = cost(x, y);
            if (c === BLOCKED) continue;
            if (!best || c < best.c || (c === best.c && remaining.get(y) > remaining.get(best.y))) best = { y, c };
        }
        if (best) add(x, best.y); else stuck.add(x);
    }

    // 2. Repair leftovers by breaking an earlier pair (A, B):
    //    one player X with 2+ slots -> (X, A) + (X, B)
    //    two players X, Y           -> (X, A) + (Y, B)
    const pairCost = ([a, b]) => baseCost(players, ctx, a, b);
    for (let guard = 0; guard < 500; guard++) {
        const left = open();
        let fixed = false;
        outer:
        for (let li = 0; li < left.length; li++) {
            const x = left[li];
            const partners = remaining.get(x) >= 2 ? [x, ...left.filter(id => id !== x)] : left.filter(id => id !== x);
            for (const y of partners) {
                for (let i = 0; i < pairs.length; i++) {
                    const [a, b] = pairs[i];
                    const old = pairCost(pairs[i]);
                    remove(i);
                    for (const [p, q] of [[a, b], [b, a]]) {
                        const c1 = cost(x, p);
                        if (c1 === BLOCKED) continue;
                        inRound.add(pairKey(x, p));
                        const c2 = cost(y, q);
                        inRound.delete(pairKey(x, p));
                        if (c2 === BLOCKED) continue;
                        if (c1 + c2 > old + 2 * RECENT_COST) continue; // keep variety reasonable
                        add(x, p); add(y, q);
                        fixed = true;
                        break outer;
                    }
                    pairs.splice(i, 0, [a, b]); inRound.add(pairKey(a, b));
                    remaining.set(a, remaining.get(a) - 1); remaining.set(b, remaining.get(b) - 1);
                }
            }
        }
        if (!fixed) break;
    }

    // 3. Improve variety: swap partners between two pairs when that removes recent rematches.
    for (let pass = 0; pass < 3; pass++) {
        let improved = false;
        for (let i = 0; i < pairs.length; i++) {
            if (pairCost(pairs[i]) === 0) continue;
            for (let j = 0; j < pairs.length; j++) {
                if (i === j) continue;
                const [a, b] = pairs[i];
                const [c, d] = pairs[j];
                const before = pairCost(pairs[i]) + pairCost(pairs[j]);
                for (const [p1, p2] of [[[a, c], [b, d]], [[a, d], [b, c]]]) {
                    const k1 = pairKey(...p1), k2 = pairKey(...p2);
                    if (k1 === k2) continue;
                    inRound.delete(pairKey(a, b)); inRound.delete(pairKey(c, d));
                    const c1 = cost(...p1), c2 = cost(...p2);
                    if (c1 !== BLOCKED && c2 !== BLOCKED && c1 + c2 < before) {
                        pairs[i] = p1; pairs[j] = p2; inRound.add(k1); inRound.add(k2);
                        improved = true;
                        break;
                    }
                    inRound.add(pairKey(a, b)); inRound.add(pairKey(c, d));
                }
            }
        }
        if (!improved) break;
    }

    const leftover = [];
    for (const [id, n] of remaining) for (let k = 0; k < n; k++) leftover.push(id);
    return { pairs, leftover };
}

// Record pairings so later planning in the same run sees them as open games.
function notePairing(ctx, a, b) {
    ctx.openPairs.add(pairKey(a, b));
    for (const [x, y] of [[a, b], [b, a]]) {
        const key = String(x);
        ctx.opponents.set(key, [String(y), ...(ctx.opponents.get(key) || [])].slice(0, RECENT_OPPONENTS));
    }
}

// Record the template chosen for a pairing.
function noteTemplate(ctx, a, b, templateId) {
    for (const x of [a, b]) {
        const key = String(x);
        ctx.maps.set(key, [String(templateId), ...(ctx.maps.get(key) || [])].slice(0, RECENT_MAPS));
    }
}

// Random template neither player has played recently; relaxes to one player's
// history, then to the full pool.
function pickTemplate(a, b, templates, ctx, random = Math.random) {
    if (!templates.length) return null;
    const ra = new Set(ctx.maps.get(String(a)) || []);
    const rb = new Set(ctx.maps.get(String(b)) || []);
    const tiers = [
        templates.filter(t => !ra.has(String(t.id)) && !rb.has(String(t.id))),
        templates.filter(t => !ra.has(String(t.id)) || !rb.has(String(t.id))),
        templates,
    ];
    const pool = tiers.find(t => t.length > 0);
    return pool[Math.floor(random() * pool.length)];
}

module.exports = {
    RECENT_OPPONENTS, RECENT_MAPS, pairKey,
    buildVarietyContext, planPairings, notePairing, noteTemplate, pickTemplate,
};
