// Variety rules for the matchmaker: avoid repeat opponents and repeat maps.
// Hard rules: never yourself, never your last opponent (the original rule).
// Preferences, strongest first: no second open game with the same opponent,
// then no opponent from either player's last few games. When nobody satisfies a
// preference the matchmaker falls back rather than leave a slot unfilled.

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

// Hard rules: not yourself, not each other's last opponent.
function allowedPair(players, a, b) {
    if (String(a) === String(b)) return false;
    return !wereLastOpponents(players, a, b);
}

// Index in `candidates` of the best opponent for `first`, or -1.
// Scans from the end (slots are shuffled, so this stays random).
function pickOpponentIndex(first, candidates, players, ctx) {
    const best = [-1, -1, -1]; // fresh, recent-but-not-open, already-open
    for (let i = candidates.length - 1; i >= 0; i--) {
        const c = candidates[i];
        if (!allowedPair(players, first, c)) continue;
        const tier = ctx.openPairs.has(pairKey(first, c)) ? 2 : recentlyFaced(ctx, first, c) ? 1 : 0;
        if (tier === 0) return i;
        if (best[tier] === -1) best[tier] = i;
    }
    return best[1] !== -1 ? best[1] : best[2];
}

// Record a newly made pairing so later picks in the same run see it.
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
    buildVarietyContext, allowedPair, pickOpponentIndex, notePairing, noteTemplate, pickTemplate,
};
