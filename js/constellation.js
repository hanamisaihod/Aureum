// ============================================================================
// AUREUM — Constellation (Opt-in Breakthrough Skill Map)
// ============================================================================
// Hidden until the user flips `enableConstellation` inside Forge. Persistence
// lives in two isolated top-level collections (`skillDomains`, `skillNodes`)
// scoped by the same `user` field Aureum already uses for `logs`, so no existing
// collection, document, or settings payload is ever rewritten or bloated.
//
// The normalisation/layout/deletion planners at the top are deliberately pure
// and DOM-free, so they can be unit-tested from Node (tests/constellation.test.js).

const CONSTELLATION_STAGE_META = Object.freeze([
    Object.freeze({ stage: 1, key: 'spark', name: 'Spark', tagline: 'Just clicked' }),
    Object.freeze({ stage: 2, key: 'drilling', name: 'Drilling', tagline: 'In active reps' }),
    Object.freeze({ stage: 3, key: 'reliable', name: 'Reliable', tagline: 'Locked in' }),
    Object.freeze({ stage: 4, key: 'keystone', name: 'Keystone', tagline: 'Second nature' })
]);

const CONSTELLATION_ACCENTS = Object.freeze(['gold', 'sky', 'emerald', 'rose', 'violet', 'teal']);
const CONSTELLATION_MAX_PINNED = 2;
const CONSTELLATION_CARD_WIDTH = 176;
const CONSTELLATION_CARD_HEIGHT = 176;
const CONSTELLATION_HOLD_GRACE_MS = 140;
const CONSTELLATION_HOLD_TOTAL_MS = 1000;
const CONSTELLATION_HOLD_FILL_MS = CONSTELLATION_HOLD_TOTAL_MS - CONSTELLATION_HOLD_GRACE_MS;
const CONSTELLATION_HOLD_DRIFT_PX = 6;      // early drag cancels the hold
const CONSTELLATION_PAN_THRESHOLD_PX = 6;   // movement that starts a canvas pan
const CONSTELLATION_TARGET_RADIUS = 100;
const CONSTELLATION_ROOT_TARGET_RADIUS = 96;
const CONSTELLATION_HOLD_RING_RADIUS = 76;
const CONSTELLATION_HOLD_RING_CIRCUMFERENCE = 477.5;
const CONSTELLATION_CORE_RADIUS = 204;   // inner core ring (multiple roots)
const CONSTELLATION_RING_BASE = 228;     // first orbital ring
const CONSTELLATION_RING_GAP = 256;      // distance between concentric rings
const CONSTELLATION_PADDING = 110;
const CONSTELLATION_ZOOM_MIN = 0.4;
const CONSTELLATION_ZOOM_MAX = 1.6;
const CONSTELLATION_IMAGE_MAX_DIMENSION = 900;
const CONSTELLATION_IMAGE_QUALITY = 0.78;
const CONSTELLATION_IMAGE_MAX_BYTES = 180 * 1024;
const CONSTELLATION_IMAGE_BUDGET_BYTES = 760 * 1024;
const CONSTELLATION_LOCAL_PREFIX = 'aureum_constellation_v1';
const CONSTELLATION_SETTING_KEY = 'aureum_enable_constellation_v1';
// The ✕ button returns to wherever the operator came from. The historical
// chronicle(s) tab is the safe landing spot for a direct `#constellation` load.
const CONSTELLATION_DEFAULT_TAB = 'chronicles';
const CONSTELLATION_SVG_NS = 'http://www.w3.org/2000/svg';
const CONSTELLATION_TAB_ALIASES = Object.freeze({
    chronicle: 'chronicles',
    chronicles: 'chronicles',
    sanctuary: 'sanctuary',
    crucible: 'crucible',
    horizon: 'horizon',
    relics: 'relics',
    forge: 'forge'
});

// ----------------------------------------------------------------------------
// PURE HELPERS — normalisation, layout, deletion planning, formatting
// ----------------------------------------------------------------------------

function _constellationNumber(value, fallback) {
    const parsed = typeof value === 'number' ? value : parseFloat(value);
    return Number.isFinite(parsed) ? parsed : fallback;
}

function _constellationClamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
}

function _constellationRound(value) {
    return Math.round((Number(value) + Number.EPSILON) * 10) / 10;
}

function _constellationToIso(value) {
    if (!value) return null;
    if (typeof value === 'string') return value;
    if (typeof value.toDate === 'function') {
        try {
            const d = value.toDate();
            if (d instanceof Date && !isNaN(d.getTime())) return d.toISOString();
        } catch (e) {}
    }
    if (typeof value === 'object' && typeof value.seconds === 'number') {
        const d = new Date(value.seconds * 1000);
        return isNaN(d.getTime()) ? null : d.toISOString();
    }
    const d = value instanceof Date ? value : new Date(value);
    return isNaN(d.getTime()) ? null : d.toISOString();
}

function constellationNormalizeStage(value) {
    const parsed = Math.round(_constellationNumber(value, 1));
    return _constellationClamp(parsed, 1, 4);
}

function constellationStageMeta(stage) {
    return CONSTELLATION_STAGE_META[constellationNormalizeStage(stage) - 1];
}

function constellationNormalizeAccent(value, fallback) {
    const token = String(value || '').trim().toLowerCase();
    if (CONSTELLATION_ACCENTS.includes(token)) return token;
    const safeFallback = String(fallback || '').trim().toLowerCase();
    return CONSTELLATION_ACCENTS.includes(safeFallback) ? safeFallback : 'gold';
}

function _constellationNormalizeChecklist(value) {
    if (!Array.isArray(value)) return [];
    return value
        .filter(item => item && typeof item === 'object')
        .map((item, index) => ({
            id: String(item.id || `chk_${index}`),
            text: String(item.text || '').trim().slice(0, 240),
            done: Boolean(item.done)
        }))
        .filter(item => item.text.length > 0);
}

function _constellationNormalizeMilestones(value) {
    if (!Array.isArray(value)) return [];
    return value
        .filter(item => item && typeof item === 'object')
        .map((item, index) => {
            const image = typeof item.imageDataUrl === 'string' && item.imageDataUrl.startsWith('data:image/')
                ? item.imageDataUrl
                : null;
            return {
                id: String(item.id || `ms_${index}`),
                date: _constellationToIso(item.date) || '',
                note: String(item.note || '').trim().slice(0, 600),
                stageReached: constellationNormalizeStage(item.stageReached),
                imageDataUrl: image
            };
        });
}

function constellationNormalizeDomain(doc, index = 0) {
    const raw = (doc && typeof doc === 'object') ? doc : {};
    const fallbackAccent = CONSTELLATION_ACCENTS[index % CONSTELLATION_ACCENTS.length];
    return {
        id: String(raw.id || raw.docId || `domain_${index}`),
        name: String(raw.name || '').trim().slice(0, 48) || 'Untitled Domain',
        accentColor: constellationNormalizeAccent(raw.accentColor, fallbackAccent),
        order: _constellationNumber(raw.order, index),
        createdAt: _constellationToIso(raw.createdAt)
    };
}

function constellationNormalizeNode(doc, index = 0) {
    const raw = (doc && typeof doc === 'object') ? doc : {};
    return {
        id: String(raw.id || raw.docId || `node_${index}`),
        domainId: String(raw.domainId || ''),
        parentId: (typeof raw.parentId === 'string' && raw.parentId.trim()) ? raw.parentId : null,
        title: String(raw.title || '').trim().slice(0, 90) || 'Untitled Breakthrough',
        coreRule: String(raw.coreRule || '').trim().slice(0, 280),
        mechanics: String(raw.mechanics || '').slice(0, 4000),
        checklist: _constellationNormalizeChecklist(raw.checklist),
        trapsAndFixes: String(raw.trapsAndFixes || '').slice(0, 4000),
        stage: constellationNormalizeStage(raw.stage),
        pinned: Boolean(raw.pinned),
        milestones: _constellationNormalizeMilestones(raw.milestones),
        createdAt: _constellationToIso(raw.createdAt),
        updatedAt: _constellationToIso(raw.updatedAt)
    };
}

/** Live per-domain counters for the encouraging progress strip. */
function constellationComputeStats(nodes, domainId) {
    const list = (Array.isArray(nodes) ? nodes : []).filter(node => node && (!domainId || node.domainId === domainId));
    const stats = {
        total: list.length,
        breakthroughs: list.length,
        spark: 0,
        drilling: 0,
        reliable: 0,
        keystone: 0,
        keystones: 0,
        pinned: 0,
        checklistDone: 0,
        checklistTotal: 0
    };
    list.forEach(node => {
        const stage = constellationNormalizeStage(node.stage);
        if (stage === 1) stats.spark += 1;
        else if (stage === 2) stats.drilling += 1;
        else if (stage === 3) stats.reliable += 1;
        else { stats.keystone += 1; stats.keystones += 1; }
        if (node.pinned) stats.pinned += 1;
        (node.checklist || []).forEach(item => {
            stats.checklistTotal += 1;
            if (item.done) stats.checklistDone += 1;
        });
    });
    return stats;
}

/**
 * Focus Mode's left-panel readout — mastery, lineage and recency for one node,
 * derived purely from node documents so it stays unit-testable.
 *
 * @param {object} node the focused node
 * @param {Array<object>} [allNodes] every node in the map (for children/parent)
 * @returns {{stage:number, masteryDone:number, masteryTotal:number,
 *            masteryPercent:number, children:number, milestones:number,
 *            lastTouched:string|null, parentId:string|null, parentTitle:string}}
 */
function constellationFocusSummary(node, allNodes) {
    const doc = (node && typeof node === 'object') ? node : {};
    const list = (Array.isArray(allNodes) ? allNodes : []).filter(entry => entry && entry.id);
    const checklist = Array.isArray(doc.checklist) ? doc.checklist : [];
    const masteryTotal = checklist.length;
    const masteryDone = checklist.filter(item => item && item.done).length;
    const milestones = Array.isArray(doc.milestones) ? doc.milestones : [];
    const children = list.filter(entry => entry.id !== doc.id && entry.parentId === doc.id
        && (!doc.domainId || entry.domainId === doc.domainId)).length;
    const parent = doc.parentId ? (list.find(entry => entry.id === doc.parentId) || null) : null;
    return {
        stage: constellationNormalizeStage(doc.stage),
        masteryDone,
        masteryTotal,
        masteryPercent: masteryTotal ? Math.round((masteryDone / masteryTotal) * 100) : 0,
        children,
        milestones: milestones.length,
        lastTouched: _constellationToIso(doc.updatedAt) || _constellationToIso(doc.createdAt),
        parentId: parent ? parent.id : null,
        parentTitle: parent ? String(parent.title || '').trim() : ''
    };
}

/**
 * Omni-directional radial "skill circle" layout.
 *
 * Roots live at the origin (a single root) or spread across an inner core
 * circle when several exist. Every root owns an angular wedge of the full 2π
 * proportional to the number of leaves in its branch, so a fat branch always
 * gets a wider slice and wedges can never collide. Each child inherits a
 * sub-wedge and sits on a concentric orbital ring at
 * `radius = baseRadius + depth * ringGap`, measured from the origin.
 *
 * Returned coordinates are card *centres* in stage space, already shifted so
 * the origin sits in the middle of the returned bounding box (orbit rings stay
 * perfectly concentric with the canvas). Cycles and orphaned parentIds degrade
 * gracefully to roots, exactly like the old tree planner did.
 */
function constellationComputeLayout(nodes, options = {}) {
    const cardWidth = _constellationNumber(options.cardWidth, CONSTELLATION_CARD_WIDTH);
    const cardHeight = _constellationNumber(options.cardHeight, CONSTELLATION_CARD_HEIGHT);
    const ringGap = Math.max(60, _constellationNumber(options.ringGap, CONSTELLATION_RING_GAP));
    const baseRadius = Math.max(0, _constellationNumber(options.baseRadius, CONSTELLATION_RING_BASE));
    const coreRadius = Math.max(0, _constellationNumber(options.coreRadius, CONSTELLATION_CORE_RADIUS));

    const list = (Array.isArray(nodes) ? nodes : []).filter(node => node && node.id);
    const byId = new Map();
    list.forEach(node => { if (!byId.has(node.id)) byId.set(node.id, node); });

    const childIds = new Map();
    const roots = [];
    list.forEach(node => {
        const parentId = (typeof node.parentId === 'string' && node.parentId && node.parentId !== node.id && byId.has(node.parentId))
            ? node.parentId
            : null;
        if (!parentId) { roots.push(node.id); return; }
        if (!childIds.has(parentId)) childIds.set(parentId, []);
        childIds.get(parentId).push(node.id);
    });

    // Cycle breaker: anything unreachable from a real root is promoted to root.
    const reachable = new Set();
    const walk = (id, stack) => {
        if (!id || reachable.has(id) || stack.has(id)) return;
        reachable.add(id);
        stack.add(id);
        (childIds.get(id) || []).forEach(child => walk(child, stack));
        stack.delete(id);
    };
    roots.forEach(id => walk(id, new Set()));
    list.forEach(node => {
        if (reachable.has(node.id)) return;
        if (node.parentId && childIds.has(node.parentId)) {
            childIds.set(node.parentId, childIds.get(node.parentId).filter(id => id !== node.id));
        }
        roots.push(node.id);
        walk(node.id, new Set());
    });

    const rootIds = Array.from(new Set(roots));

    // Leaf weight — wider branches earn wider wedges.
    const weights = new Map();
    const weight = (id, stack) => {
        if (weights.has(id)) return weights.get(id);
        if (stack.has(id)) return 1;
        stack.add(id);
        const kids = childIds.get(id) || [];
        let total = 0;
        kids.forEach(kid => { total += weight(kid, stack); });
        stack.delete(id);
        const value = Math.max(1, kids.length ? total : 1);
        weights.set(id, value);
        return value;
    };
    rootIds.forEach(id => weight(id, new Set()));

    // Depth + ring population decide how roomy each orbit has to be.
    const depthOf = new Map(rootIds.map(id => [id, 0]));
    const queue = [...rootIds];
    while (queue.length) {
        const id = queue.shift();
        const depth = depthOf.get(id) || 0;
        (childIds.get(id) || []).forEach(kid => {
            if (depthOf.has(kid)) return;
            depthOf.set(kid, depth + 1);
            queue.push(kid);
        });
    }
    const population = new Map();
    depthOf.forEach(depth => population.set(depth, (population.get(depth) || 0) + 1));
    const ringRadius = (depth) => {
        const formula = baseRadius + depth * ringGap;
        const count = population.get(depth) || 0;
        // Circumference guard: dense rings grow so cards never touch.
        const roomy = (count * (cardWidth + 20)) / (Math.PI * 2);
        return _constellationRound(Math.max(formula, roomy));
    };

    const positions = new Map();
    const place = (id, depth, angleStart, angleEnd, radius) => {
        const span = Math.max(0, angleEnd - angleStart);
        const angle = angleStart + span / 2;
        positions.set(id, {
            x: radius * Math.cos(angle),
            y: radius * Math.sin(angle),
            angle,
            span,
            depth,
            radius,
            leaves: weights.get(id) || 1
        });
        const kids = childIds.get(id) || [];
        if (!kids.length) return;
        const total = kids.reduce((sum, kid) => sum + (weights.get(kid) || 1), 0) || 1;
        const childRadius = ringRadius(depth + 1);
        let cursor = angleStart;
        kids.forEach(kid => {
            const kidSpan = span * ((weights.get(kid) || 1) / total);
            place(kid, depth + 1, cursor, cursor + kidSpan, childRadius);
            cursor += kidSpan;
        });
    };

    const totalWeight = rootIds.reduce((sum, id) => sum + (weights.get(id) || 1), 0) || 1;
    let cursor = -Math.PI / 2;
    if (rootIds.length === 1) {
        // A lone root is the literal centre of the circle.
        place(rootIds[0], 0, cursor, cursor + Math.PI * 2, 0);
    } else {
        rootIds.forEach(id => {
            const span = (Math.PI * 2) * ((weights.get(id) || 1) / totalWeight);
            place(id, 0, cursor, cursor + span, coreRadius);
            cursor += span;
        });
    }

    // Symmetric bounds keep the origin dead-centre so the rings read true.
    let halfWidth = cardWidth / 2;
    let halfHeight = cardHeight / 2;
    positions.forEach(pos => {
        halfWidth = Math.max(halfWidth, Math.abs(pos.x) + cardWidth / 2);
        halfHeight = Math.max(halfHeight, Math.abs(pos.y) + cardHeight / 2);
    });
    halfWidth = _constellationRound(halfWidth);
    halfHeight = _constellationRound(halfHeight);
    positions.forEach((pos, id) => positions.set(id, {
        ...pos,
        x: _constellationRound(pos.x + halfWidth),
        y: _constellationRound(pos.y + halfHeight)
    }));

    const rings = new Set();
    positions.forEach(pos => { if (pos.depth > 0 && pos.radius > 0) rings.add(pos.radius); });
    if (rootIds.length > 1 && coreRadius > 0) rings.add(_constellationRound(coreRadius));

    let maxDepth = 0;
    positions.forEach(pos => { maxDepth = Math.max(maxDepth, pos.depth); });

    return {
        positions,
        width: _constellationRound(halfWidth * 2),
        height: _constellationRound(halfHeight * 2),
        center: { x: halfWidth, y: halfHeight },
        rings: Array.from(rings).sort((a, b) => a - b),
        maxDepth,
        cardWidth,
        cardHeight,
        roots: rootIds
    };
}

/** Straight, razor-sharp connector between two card centres. */
function constellationEdgeLine(from, to) {
    if (!from || !to) return '';
    return `M ${_constellationRound(from.x)} ${_constellationRound(from.y)} L ${_constellationRound(to.x)} ${_constellationRound(to.y)}`;
}

/**
 * Pure, layout-only connector builder kept for unit tests and previews. The
 * live canvas measures rendered cards instead (redrawConstellationEdges), so a
 * card that grows with a longer title can never drift off its line.
 */
function constellationBuildEdges(nodes, layout) {
    if (!layout || !layout.positions || typeof layout.positions.get !== 'function') return [];
    const list = Array.isArray(nodes) ? nodes : [];
    const byId = new Map(list.filter(node => node && node.id).map(node => [node.id, node]));
    const edges = [];
    layout.positions.forEach((pos, id) => {
        const node = byId.get(id);
        if (!node || !node.parentId) return;
        const parent = byId.get(node.parentId);
        const parentPos = layout.positions.get(node.parentId);
        if (!parent || !parentPos) return;
        edges.push({
            parentId: parent.id,
            childId: id,
            parentStage: constellationNormalizeStage(parent.stage),
            childStage: constellationNormalizeStage(node.stage),
            x1: _constellationRound(parentPos.x),
            y1: _constellationRound(parentPos.y),
            x2: _constellationRound(pos.x),
            y2: _constellationRound(pos.y),
            path: constellationEdgeLine(parentPos, pos)
        });
    });
    return edges;
}

/**
 * Highway routing for Focus Mode: the far end of any connector touching the
 * focused node, or null for every unrelated line.
 */
function constellationHighwayTarget(edge, focusedId) {
    if (!edge || !focusedId) return null;
    if (edge.parentId === focusedId) return edge.childId || null;
    if (edge.childId === focusedId) return edge.parentId || null;
    return null;
}



/** Recursive descendant ids, cycle-safe and excluding the node itself. */
function constellationCollectDescendantIds(nodes, nodeId) {
    const list = Array.isArray(nodes) ? nodes : [];
    const childrenByParent = new Map();
    list.forEach(node => {
        if (!node || !node.id || !node.parentId) return;
        if (!childrenByParent.has(node.parentId)) childrenByParent.set(node.parentId, []);
        childrenByParent.get(node.parentId).push(node.id);
    });
    const seen = new Set([nodeId]);
    const out = [];
    const stack = [...(childrenByParent.get(nodeId) || [])];
    while (stack.length) {
        const id = stack.pop();
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(id);
        (childrenByParent.get(id) || []).forEach(child => {
            if (!seen.has(child)) stack.push(child);
        });
    }
    return out;
}

/**
 * Cycle-proof re-parent guard: `nodeId` plus every descendant. A node's
 * `parentId` may never be set to any id inside this set, so a branch can never
 * be folded into itself. Cycle-safe: a corrupt loop terminates.
 */
function constellationGetDescendantIds(nodeId, allNodes) {
    const blocked = new Set();
    if (!nodeId) return blocked;
    blocked.add(String(nodeId));
    constellationCollectDescendantIds(allNodes, nodeId).forEach(id => blocked.add(id));
    return blocked;
}

/**
 * Valid re-parent targets: nodes in the same domain, never the node itself and
 * never one of its descendants. Sorted by tier so the dropdown reads top-down.
 */
function constellationParentCandidates(nodes, nodeId) {
    const list = Array.isArray(nodes) ? nodes : [];
    const target = list.find(node => node && node.id === nodeId);
    if (!target) return [];
    const blocked = constellationGetDescendantIds(nodeId, list);
    return list
        .filter(node => node && node.id && !blocked.has(node.id) && node.domainId === target.domainId)
        .sort((a, b) => (constellationNormalizeStage(a.stage) - constellationNormalizeStage(b.stage))
            || String(a.title || '').localeCompare(String(b.title || '')));
}

/**
 * Deterministic neural pulse geometry for one connector.
 * Count, radius, duration and negative start delay all derive from the child id,
 * so particles are already mid-flight on the very first frame and re-renders can
 * never sync every pulse back to the parent card.
 */
function constellationPulseSpecs(childId) {
    const hashOf = (seed) => {
        let hash = 2166136261;
        const text = String(seed == null ? '' : seed);
        for (let index = 0; index < text.length; index += 1) {
            hash ^= text.charCodeAt(index);
            hash = Math.imul(hash, 16777619);
        }
        return hash >>> 0;
    };
    const base = hashOf(childId);
    const count = 1 + (base % 2); // 1–2 pulses per connector
    const specs = [];
    for (let index = 0; index < count; index += 1) {
        const hash = hashOf(`${childId}::${index}`);
        const r = _constellationRound(1.6 + ((hash % 17) / 16) * 1.6);
        const dur = _constellationRound(2.8 + (((hash >>> 8) % 33) / 10));
        const rawDelay = _constellationRound(((hash >>> 16) % 59) / 10);
        const begin = rawDelay > 0 ? -rawDelay : -0.6;
        specs.push({ r, dur, begin });
    }
    return specs;
}

/**
 * Plans a single hold-to-re-parent move. `null` detaches to Center (Root).
 * Descendants are never valid targets, so circular loops stay impossible.
 */
function constellationPlanReparent(nodes, sourceId, targetId) {
    const list = Array.isArray(nodes) ? nodes : [];
    const source = list.find(node => node && node.id === sourceId);
    if (!source) {
        return { valid: false, sourceId, parentId: null, changed: false };
    }
    const chosen = (typeof targetId === 'string' && targetId.trim()) ? targetId.trim() : null;
    if (chosen) {
        const blocked = constellationGetDescendantIds(sourceId, list);
        const target = list.find(node => node && node.id === chosen);
        if (!target || blocked.has(chosen) || target.domainId !== source.domainId) {
            return { valid: false, sourceId, parentId: source.parentId || null, changed: false };
        }
    }
    return {
        valid: true,
        sourceId: source.id,
        parentId: chosen,
        changed: (source.parentId || null) !== chosen
    };
}

/**
 * Plans an atomic node delete.
 * - reparent: delete the node and re-attach direct children to a target node
 *             (defaults to the node's own parent, or any explicitly chosen id).
 * - promote:  delete the node, lift the oldest direct child to the node's tier,
 *             and nest every remaining sibling under that promoted child.
 * - branch:   delete the node plus every descendant.
 * A target inside the deleted set is always refused, so nothing can be orphaned
 * or attached to a node that is disappearing in the same batch.
 * Every non-branch mode also returns per-node `updates`, so a single batch can
 * persist the whole re-shaped branch without collapsing tiers.
 */
function constellationPlanNodeDelete(nodes, nodeId, mode = 'reparent', targetParentId) {
    const list = Array.isArray(nodes) ? nodes : [];
    const target = list.find(node => node && node.id === nodeId);
    if (!target) {
        return { valid: false, mode, deleteIds: [], updateIds: [], updates: [], reparentTo: null };
    }
    if (mode === 'branch') {
        return {
            valid: true,
            mode: 'branch',
            deleteIds: [nodeId, ...constellationCollectDescendantIds(list, nodeId)],
            updateIds: [],
            updates: [],
            reparentTo: null
        };
    }
    const children = list.filter(node => node && node.parentId === nodeId && node.id !== nodeId);
    const childIds = new Set(children.map(child => child.id));

    if (mode === 'promote') {
        if (!children.length) {
            return { valid: false, mode: 'promote', deleteIds: [], updateIds: [], updates: [], reparentTo: null };
        }
        // Oldest direct child wins; array order breaks ties so it is deterministic.
        const ordered = children
            .map((child, index) => ({ child, index, time: _constellationTime(child.createdAt) }))
            .sort((a, b) => (a.time - b.time) || (a.index - b.index));
        const promoted = ordered[0].child;
        const siblings = ordered.slice(1).map(entry => entry.child);
        const branchParent = target.parentId && target.parentId !== nodeId && !childIds.has(target.parentId)
            ? target.parentId
            : null;
        const promotedParent = (() => {
            if (!branchParent) return null;
            const parent = list.find(node => node && node.id === branchParent);
            return parent && parent.domainId === target.domainId ? branchParent : null;
        })();
        const updates = [
            { id: promoted.id, parentId: promotedParent },
            ...siblings.map(child => ({ id: child.id, parentId: promoted.id }))
        ];
        return {
            valid: true,
            mode: 'promote',
            deleteIds: [nodeId],
            updateIds: updates.map(update => update.id),
            updates,
            reparentTo: promotedParent,
            promotedId: promoted.id
        };
    }

    // `undefined` means "inherit the node's own parent"; an explicit null/'' means
    // the operator chose Center (Root) in the picker, so children detach.
    const explicitTarget = targetParentId !== undefined;
    const chosen = (typeof targetParentId === 'string' && targetParentId.trim()) ? targetParentId.trim() : null;
    let reparentTo = explicitTarget ? chosen : (target.parentId || null);
    if (reparentTo && (reparentTo === nodeId || constellationGetDescendantIds(nodeId, list).has(reparentTo))) {
        reparentTo = target.parentId && target.parentId !== nodeId ? target.parentId : null;
    }
    if (reparentTo) {
        const parent = list.find(node => node && node.id === reparentTo);
        if (!parent || parent.domainId !== target.domainId) reparentTo = null;
    }
    // A corrupt parentId pointing at one of the children would create a loop.
    if (reparentTo && childIds.has(reparentTo)) reparentTo = null;
    const updates = children.map(child => ({ id: child.id, parentId: reparentTo }));
    return {
        valid: true,
        mode: 'reparent',
        deleteIds: [nodeId],
        updateIds: children.map(child => child.id),
        updates,
        reparentTo
    };
}

function constellationPlanDomainDelete(nodes, domainId) {
    const list = Array.isArray(nodes) ? nodes : [];
    return list.filter(node => node && node.domainId === domainId).map(node => node.id);
}

/** Normalises a delete plan into per-node `{ id, parentId }` writes. */
function constellationPlanUpdates(plan) {
    if (!plan || !plan.valid) return [];
    const updates = (Array.isArray(plan.updates) && plan.updates.length)
        ? plan.updates
        : (Array.isArray(plan.updateIds) ? plan.updateIds : []).map(id => ({ id, parentId: plan.reparentTo || null }));
    return updates.map(update => ({ id: update.id, parentId: update.parentId || null }));
}

/** Query + stage filter used by the dimming search on the canvas. */
function constellationNodeMatches(node, query, stageFilter) {
    if (!node) return false;
    const filter = stageFilter || 'all';
    if (filter === 'spark' && constellationNormalizeStage(node.stage) !== 1) return false;
    if (filter === 'drilling' && constellationNormalizeStage(node.stage) !== 2) return false;
    if (filter === 'reliable' && constellationNormalizeStage(node.stage) !== 3) return false;
    if (filter === 'keystones' && constellationNormalizeStage(node.stage) !== 4) return false;
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    const haystack = [
        node.title,
        node.coreRule,
        node.mechanics,
        node.trapsAndFixes,
        (node.checklist || []).map(item => item.text).join(' ')
    ].join(' ').toLowerCase();
    return haystack.includes(q);
}

function constellationFormatDate(value) {
    const iso = _constellationToIso(value);
    if (!iso) return 'Undated';
    const date = new Date(iso);
    if (isNaN(date.getTime())) return 'Undated';
    try {
        return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (e) {
        return date.toDateString();
    }
}

/** Compact `Dec 1` stamp for the tight Focus Mode stat cells and timeline. */
function _constellationShortDate(value) {
    const iso = _constellationToIso(value);
    if (!iso) return '—';
    const date = new Date(iso);
    if (isNaN(date.getTime())) return '—';
    try {
        return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch (e) {
        return iso.slice(0, 10);
    }
}

/**
 * Encoded byte size of a base64 data URL (Firestore stores the base64 text, so
 * this is the conservative number used by the 180KB image guard).
 */
function constellationDataUrlBytes(dataUrl) {
    if (typeof dataUrl !== 'string') return 0;
    const comma = dataUrl.indexOf(',');
    if (comma < 0) return dataUrl.length;
    return Math.max(0, dataUrl.length - comma - 1);
}

/**
 * Canonical tab id for the ✕ return trip. `'chronicle'` is accepted as an alias
 * for `'chronicles'`, and the opt-in tab itself is never a valid destination.
 */
function constellationNormalizeTabId(tabId) {
    const raw = String(tabId == null ? '' : tabId).trim().toLowerCase();
    if (!raw || raw === 'constellation') return null;
    return CONSTELLATION_TAB_ALIASES[raw] || null;
}

/**
 * Pure magnetic-drop resolver. Valid node circles always win over every other
 * drop destination, and the nearest circle inside `radius` is chosen. Because a
 * lone T1 root sits at the stage origin (0, 0), this ordering is what stops a
 * centre "detach" target from hijacking a drop aimed at that root.
 *
 * @param {{x:number,y:number}|null} point stage-space pointer position
 * @param {Map<string,{x:number,y:number}>|Object|null} centers node id → centre
 * @param {Set<string>|Array<string>} [invalidIds] self + descendants
 * @param {number} [radius] magnetic snap radius
 * @returns {{nodeId: string|null, distance: number}}
 */
function constellationResolveDropTarget(point, centers, invalidIds, radius = CONSTELLATION_TARGET_RADIUS) {
    const empty = { nodeId: null, distance: Infinity };
    if (!point || !centers) return empty;
    const px = Number(point.x);
    const py = Number(point.y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return empty;
    const blocked = invalidIds instanceof Set
        ? invalidIds
        : new Set(Array.isArray(invalidIds) ? invalidIds.map(id => String(id)) : []);
    const entries = (typeof centers.entries === 'function' && typeof centers.get === 'function')
        ? Array.from(centers.entries())
        : Object.entries(centers);
    let bestId = null;
    let bestDistance = Infinity;
    entries.forEach(([id, center]) => {
        if (!id || !center || blocked.has(id)) return;
        const dx = Number(center.x) - px;
        const dy = Number(center.y) - py;
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
        const distance = Math.hypot(dx, dy);
        if (distance <= radius && distance < bestDistance) {
            bestDistance = distance;
            bestId = id;
        }
    });
    return { nodeId: bestId, distance: bestDistance };
}

// ----------------------------------------------------------------------------
// RUNTIME STATE
// ----------------------------------------------------------------------------

const constellationState = {
    user: null,
    enabled: false,
    readOnly: false,
    domains: [],
    nodes: [],
    activeDomainId: null,
    selectedNodeId: null,
    search: '',
    stageFilter: 'all',
    listeners: [],
    subscribed: false,
    // Monotonic token: a pending `aureumFirestoreReady()` wait that loses the
    // race to a teardown / re-init must never attach its listeners.
    subscribeToken: 0,
    localOnly: false,
    // One-time local → Firestore hand-off bookkeeping (per user + session).
    pendingLocal: null,
    migrationChecked: false,
    migrationPending: false,
    migrationKeepLocal: false,
    layout: null,
    view: { scale: 1, panX: 0, panY: 0 },
    // GPU pan/zoom bookkeeping: one transform write per animation frame.
    viewFrame: 0,
    pendingViewTransform: false,
    appliedTransform: '',
    viewAnimTimer: null,
    viewportRect: null,
    // Safari trackpad pinch baseline (GestureEvent.scale is relative).
    pinch: null,
    // Where the ✕ exit button returns to (defaults to the chronicle deck).
    previousActiveTab: CONSTELLATION_DEFAULT_TAB,
    renderedDomainId: null,
    needsFit: true,
    focusNodeId: null,
    focusModeId: null,
    editDraft: null,
    saveTimers: new Map(),
    drag: null,
    hold: null,
    reparent: null,
    suppressNodeClickUntil: 0,
    suppressEdgeClickUntil: 0,
    renderedPositions: new Map(),
    pasteBound: false,
    bound: false,
    promptResolver: null,
    confirmResolver: null,
    confirmOptions: [],
    confirmSelect: false,
    resizeTimer: null,
    edgeObserver: null,
    edgeSignature: '',
    observedEdgeTargets: []
};

/** True when the open map belongs to someone else (spectator view). */
function _constellationReadOnly() {
    return Boolean(constellationState.readOnly) || !_constellationIsSelf();
}


// ----------------------------------------------------------------------------
// SETTINGS, SIDEBAR VISIBILITY & LISTENER LIFECYCLE
// ----------------------------------------------------------------------------

function _constellationGenerateId(prefix) {
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function _constellationUser() {
    return (typeof viewedUser !== 'undefined' && viewedUser) ? viewedUser : 'North';
}

function _constellationIsSelf() {
    return typeof loggedInUser !== 'undefined' && loggedInUser === _constellationUser();
}

/**
 * Effective settings for the active scope: own settings when viewing yourself,
 * spectator/peer settings when the Duo HUD switched to the partner.
 */
function _constellationEffectiveSettings() {
    if (_constellationIsSelf()) {
        return (typeof userSettings !== 'undefined' && userSettings) ? userSettings : {};
    }
    // Prefer the Duo HUD cache (both users are always subscribed) so a user
    // switch can never briefly read the previous partner's flag from the
    // single-scope spectatorSettings object.
    const duo = (typeof duoPresenceData !== 'undefined' && duoPresenceData)
        ? duoPresenceData[_constellationUser()]?.settings
        : null;
    if (duo && typeof duo === 'object' && Object.keys(duo).length) return duo;
    if (typeof spectatorSettings !== 'undefined' && spectatorSettings && typeof spectatorSettings === 'object' && Object.keys(spectatorSettings).length) {
        return spectatorSettings;
    }
    return {};
}

function constellationIsEnabled() {
    const settings = _constellationEffectiveSettings();
    if (settings && typeof settings.enableConstellation === 'boolean') {
        return settings.enableConstellation === true;
    }
    // Firestore has not answered yet: the per-user localStorage cache keeps the
    // sidebar from flickering on reload and is refreshed on every toggle.
    const cached = _constellationCachedSetting(_constellationUser());
    return cached === true;
}

/** localStorage mirror of the Forge toggle for one user (fast boot cache). */
function _constellationSettingCacheKey(user) {
    return `${CONSTELLATION_SETTING_KEY}_${user}`;
}

function _constellationCachedSetting(user) {
    if (!user || typeof localStorage === 'undefined') return null;
    try {
        const scoped = localStorage.getItem(_constellationSettingCacheKey(user));
        if (scoped === 'true') return true;
        if (scoped === 'false') return false;
        // Legacy global key written by older builds (state.js still reads it).
        const legacy = localStorage.getItem(CONSTELLATION_SETTING_KEY);
        if (legacy === 'true') return true;
        if (legacy === 'false') return false;
    } catch (e) {}
    return null;
}

function _constellationWriteSettingCache(user, enabled) {
    if (!user || typeof localStorage === 'undefined') return;
    try {
        localStorage.setItem(_constellationSettingCacheKey(user), String(enabled));
        localStorage.setItem(CONSTELLATION_SETTING_KEY, String(enabled));
    } catch (e) {}
}

/**
 * Re-seeds `userSettings` from this user's local cache right after auth, before
 * the settings snapshot answers — no sidebar flicker, no cross-user leakage.
 */
function constellationSeedSettingsFromCache(user) {
    if (!user) return;
    const cached = _constellationCachedSetting(user);
    if (cached === null) return;
    if (typeof userSettings !== 'undefined' && userSettings) {
        userSettings.enableConstellation = cached;
    }
    if (typeof duoPresenceData !== 'undefined' && duoPresenceData && duoPresenceData[user]) {
        duoPresenceData[user].settings = duoPresenceData[user].settings || {};
        if (typeof duoPresenceData[user].settings.enableConstellation !== 'boolean') {
            duoPresenceData[user].settings.enableConstellation = cached;
        }
    }
    // Reveal/hide the sidebar for the operator who just signed in, before the
    // settings snapshot lands — the authoritative value corrects it afterwards.
    constellationApplyNavVisibility(cached === true);
}

function constellationApplyNavVisibility(enabled) {
    const nav = (typeof $ === 'function') ? $('nav-constellation') : null;
    if (!nav || !nav.classList) return;
    if (enabled) {
        const wasHidden = nav.classList.contains('hidden');
        nav.classList.remove('hidden');
        if (wasHidden) {
            nav.classList.remove('constellation-nav-reveal');
            void nav.offsetWidth;
            nav.classList.add('constellation-nav-reveal');
            setTimeout(() => nav.classList.remove('constellation-nav-reveal'), 600);
        }
    } else {
        nav.classList.add('hidden');
        nav.classList.remove('constellation-nav-reveal');
    }
}

function _constellationDomainById(id) {
    return constellationState.domains.find(domain => domain.id === id) || null;
}

function _constellationActiveDomain() {
    return _constellationDomainById(constellationState.activeDomainId);
}

function _constellationNodesForDomain(domainId) {
    const id = domainId || constellationState.activeDomainId;
    if (!id) return [];
    return constellationState.nodes.filter(node => node.domainId === id);
}

function _constellationFindNode(nodeId) {
    return constellationState.nodes.find(node => node.id === nodeId) || null;
}

/** Focus Mode's live focus target — null whenever both panels are closed. */
function _constellationFocusedId() {
    return constellationState.focusModeId || null;
}

function _constellationLocalKeys(user) {
    return {
        domains: `${CONSTELLATION_LOCAL_PREFIX}_domains_${user}`,
        nodes: `${CONSTELLATION_LOCAL_PREFIX}_nodes_${user}`,
        active: `${CONSTELLATION_LOCAL_PREFIX}_active_${user}`
    };
}

function _constellationEnsureActiveDomain() {
    const domains = Array.isArray(constellationState.domains) ? constellationState.domains : [];
    const has = (id) => Boolean(id) && domains.some(domain => domain.id === id);
    // A live selection always wins; storage is only consulted when nothing valid
    // is set (first load, or the active domain was just deleted).
    if (has(constellationState.activeDomainId)) {
        _constellationRememberActiveDomain();
        return;
    }
    let stored = null;
    try { stored = localStorage.getItem(_constellationLocalKeys(_constellationUser()).active); } catch (e) {}
    constellationState.activeDomainId = has(stored) ? stored : (domains.length ? domains[0].id : null);
}

function _constellationRememberActiveDomain() {
    if (!constellationState.user || !constellationState.activeDomainId) return;
    try {
        localStorage.setItem(_constellationLocalKeys(constellationState.user).active, constellationState.activeDomainId);
    } catch (e) {}
}

function _constellationReadLocal(user) {
    const empty = { domains: [], nodes: [] };
    if (!user || typeof localStorage === 'undefined') return empty;
    const keys = _constellationLocalKeys(user);
    try {
        const rawDomains = localStorage.getItem(keys.domains);
        const rawNodes = localStorage.getItem(keys.nodes);
        const parsedDomains = rawDomains ? JSON.parse(rawDomains) : [];
        const parsedNodes = rawNodes ? JSON.parse(rawNodes) : [];
        const domains = Array.isArray(parsedDomains) ? parsedDomains.map((doc, index) => constellationNormalizeDomain(doc, index)) : [];
        const nodes = Array.isArray(parsedNodes)
            ? parsedNodes.map((doc, index) => constellationNormalizeNode(doc, index)).filter(node => node.domainId)
            : [];
        return { domains, nodes };
    } catch (e) {
        return empty;
    }
}


function _constellationStripImagesForCache(nodes) {
    return nodes.map(node => ({
        ...node,
        milestones: (node.milestones || []).map(item => ({ ...item, imageDataUrl: null }))
    }));
}

function _constellationPersistLocalCache() {
    if (!constellationState.user || typeof localStorage === 'undefined') return;
    const keys = _constellationLocalKeys(constellationState.user);
    const write = (nodes) => {
        localStorage.setItem(keys.domains, JSON.stringify(constellationState.domains));
        localStorage.setItem(keys.nodes, JSON.stringify(nodes));
    };
    try {
        write(constellationState.nodes);
    } catch (e) {
        // Screenshot proofs can exhaust the 5MB quota — keep the text safe.
        try { write(_constellationStripImagesForCache(constellationState.nodes)); } catch (err) {}
    }
}

function constellationTeardownListeners() {
    (constellationState.listeners || []).forEach(unsubscribe => {
        try { if (typeof unsubscribe === 'function') unsubscribe(); } catch (e) {}
    });
    constellationState.listeners = [];
    // Invalidates any subscribe that is still waiting on Firestore readiness.
    constellationState.subscribeToken += 1;
    constellationState.saveTimers.forEach(timer => clearTimeout(timer));
    constellationState.saveTimers.clear();
}

function constellationTeardown(redirect = true) {
    constellationTeardownListeners();
    _constellationTeardownEdgeObserver();
    // Never leave a queued pan/zoom frame writing into a dead stage.
    if (constellationState.viewFrame) {
        if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(constellationState.viewFrame);
        else clearTimeout(constellationState.viewFrame);
        constellationState.viewFrame = 0;
    }
    constellationState.pendingViewTransform = false;
    constellationState.subscribed = false;
    constellationState.enabled = false;
    constellationState.selectedNodeId = null;
    constellationState.focusModeId = null;
    constellationState.editDraft = null;
    constellationState.drag = null;
    // A user switch or a Forge toggle-off must leave zero stale Constellation
    // state behind — in-memory maps, filters and the camera all reset.
    constellationState.domains = [];
    constellationState.nodes = [];
    constellationState.layout = null;
    constellationState.activeDomainId = null;
    constellationState.renderedDomainId = null;
    constellationState.focusNodeId = null;
    constellationState.search = '';
    constellationState.stageFilter = 'all';
    constellationState.edgeSignature = '';
    constellationState.pendingLocal = null;
    constellationState.migrationChecked = false;
    constellationState.migrationPending = false;
    constellationState.migrationKeepLocal = false;
    constellationState.pinch = null;
    constellationState.view = { scale: 1, panX: 0, panY: 0 };
    constellationState.appliedTransform = '';
    _constellationClearHold();
    _constellationCancelReparent();
    constellationState.renderedPositions = new Map();
    const nodesEl = (typeof $ === 'function') ? $('constellation-nodes') : null;
    if (nodesEl) nodesEl.innerHTML = '';
    const edgesEl = (typeof $ === 'function') ? $('constellation-edges') : null;
    if (edgesEl) while (edgesEl.firstChild) edgesEl.removeChild(edgesEl.firstChild);
    _constellationRenderFilters();
    _constellationSyncZoomControls();
    _constellationRenderFocus();
    _constellationHideDrawer();
    constellationApplyNavVisibility(false);
    if (redirect !== false) {
        if (typeof activeTab !== 'undefined' && activeTab === 'constellation' && typeof switchTab === 'function') {
            switchTab('chronicles');
        }
        try {
            if (typeof window !== 'undefined' && window.location && window.location.hash === '#constellation') {
                window.history.replaceState(null, '', '#chronicles');
            }
        } catch (e) {}
    }
}

function constellationInitForUser() {
    const user = _constellationUser();
    if (!user) return;
    constellationTeardownListeners();
    if (constellationState.user !== user) {
        constellationState.domains = [];
        constellationState.nodes = [];
        constellationState.activeDomainId = null;
        constellationState.selectedNodeId = null;
        constellationState.search = '';
        constellationState.stageFilter = 'all';
        constellationState.renderedDomainId = null;
        constellationState.needsFit = true;
        constellationState.view = { scale: 1, panX: 0, panY: 0 };
    }
    constellationState.user = user;
    constellationState.readOnly = !_constellationIsSelf();
    constellationState.enabled = true;

    const local = _constellationReadLocal(user);
    constellationState.domains = local.domains;
    constellationState.nodes = local.nodes;
    // Snapshot of what this device already had — the one-time migration reads it.
    constellationState.pendingLocal = local;
    constellationState.migrationChecked = false;
    constellationState.migrationPending = false;
    constellationState.migrationKeepLocal = false;
    _constellationEnsureActiveDomain();

    constellationState.subscribed = true;
    _constellationSubscribe();
    _constellationBindStatic();
    renderConstellationView();
    _constellationSyncZoomControls();
}

function constellationHandleSettingsChange() {
    const enabled = constellationIsEnabled();
    // Keep the fast local mirror honest with the authoritative settings doc.
    if (_constellationIsSelf()) {
        const settings = _constellationEffectiveSettings();
        if (settings && typeof settings.enableConstellation === 'boolean') {
            _constellationWriteSettingCache(_constellationUser(), settings.enableConstellation);
        }
    }
    constellationApplyNavVisibility(enabled);
    if (!enabled) {
        if (constellationState.subscribed || constellationState.enabled) {
            constellationTeardown(true);
            return;
        }
        // Route safety even before the module ever initialized: a stale
        // #constellation hash must land on Chronicles while the toggle is off.
        try {
            if (typeof window !== 'undefined' && window.location && window.location.hash === '#constellation') {
                window.history.replaceState(null, '', '#chronicles');
            }
        } catch (e) {}
        return;
    }
    if (constellationState.enabled && constellationState.user === _constellationUser() && constellationState.subscribed) {
        constellationState.readOnly = !_constellationIsSelf();
    } else {
        constellationInitForUser();
    }
    try {
        if (typeof window !== 'undefined' && window.location && window.location.hash === '#constellation'
            && typeof activeTab !== 'undefined' && activeTab !== 'constellation'
            && typeof switchTab === 'function') {
            // Route-driven entry (direct `#constellation` load): keep the
            // default chronicle return tab instead of recording the boot tab.
            switchTab('constellation', { rememberPrevious: false });
        }
    } catch (e) {}
}

function constellationHandleUserSwitch() {
    // Flush debounced edits to the outgoing user before state is re-scoped.
    if (constellationState.saveTimers && constellationState.saveTimers.size) _constellationFlushSaves();
    constellationHandleSettingsChange();
}


// ----------------------------------------------------------------------------
// FIRESTORE SUBSCRIPTIONS (isolated collections, user-scoped)
// ----------------------------------------------------------------------------

function _constellationFirestoreReady() {
    return typeof db !== 'undefined' && db && typeof db.collection === 'function';
}

async function _constellationSubscribe() {
    if (!_constellationFirestoreReady()) {
        constellationState.localOnly = true;
        return;
    }
    // Opt-in module: with the Forge toggle off the canvas must not cost a single
    // document read, so no listener is ever attached.
    if (!constellationIsEnabled()) {
        constellationState.subscribed = false;
        return;
    }
    const user = constellationState.user;
    // Claim this subscription; a teardown or a newer subscribe invalidates it.
    const token = constellationState.subscribeToken += 1;
    // Firestore's persistent IndexedDB cache has to be live before a query
    // listener is attached, otherwise the attach throws "already been started"
    // and the collections are silently re-queried. Same ordering as AureumStore.
    if (typeof aureumFirestoreReady === 'function') {
        try { await aureumFirestoreReady(); } catch (e) {}
    }
    // The wait can straddle a user switch, a Forge toggle-off or a full
    // teardown — never attach listeners into a dead scope.
    if (token !== constellationState.subscribeToken) return;
    if (constellationState.user !== user || !constellationState.subscribed || !constellationIsEnabled()) return;
    try {
        const domainUnsub = db.collection('skillDomains').where('user', '==', user).onSnapshot(snapshot => {
            if (constellationState.user !== user) return;
            if (typeof aureumCountDocsRead === 'function') aureumCountDocsRead(snapshot.size, 'skillDomains', !!(snapshot.metadata && snapshot.metadata.fromCache));
            // First Firestore answer for this user: hand local work over once.
            if (snapshot.empty && _constellationSeedFromLocalOnce(user)) {
                constellationState.localOnly = false;
                return;
            }
            // Migration is a first-load-only path: a later empty snapshot means
            // the operator really deleted everything and must stay empty.
            constellationState.migrationChecked = true;
            const domains = [];
            snapshot.forEach(doc => {
                const data = doc.data() || {};
                data.id = doc.id;
                domains.push(constellationNormalizeDomain(data, domains.length));
            });
            domains.sort((a, b) => (a.order - b.order) || a.name.localeCompare(b.name));
            constellationState.domains = domains;
            _constellationEnsureActiveDomain();
            _constellationPersistLocalCache();
            // Never rebuild an open drawer from a server echo — it would steal
            // focus mid-typing. Explicit edits already refresh it.
            renderConstellationView({ skipDrawer: true });
        }, error => {
            constellationState.localOnly = true;
        });
        constellationState.listeners.push(domainUnsub);

        const nodeUnsub = db.collection('skillNodes').where('user', '==', user).onSnapshot(snapshot => {
            if (constellationState.user !== user) return;
            if (typeof aureumCountDocsRead === 'function') aureumCountDocsRead(snapshot.size, 'skillNodes', !!(snapshot.metadata && snapshot.metadata.fromCache));
            // A first-run migration (or one that failed offline) owns this
            // device's nodes — an empty echo must not wipe them.
            if (snapshot.empty && (constellationState.migrationPending || constellationState.migrationKeepLocal)) return;
            if (!snapshot.empty) constellationState.migrationKeepLocal = false;
            const previousById = new Map(constellationState.nodes.map(node => [node.id, node]));
            const nodes = [];
            snapshot.forEach(doc => {
                const data = doc.data() || {};
                data.id = doc.id;
                const incoming = constellationNormalizeNode(data, nodes.length);
                // A debounced local edit is newer than this echo — keep it.
                const previous = previousById.get(incoming.id);
                if (previous && constellationState.saveTimers.has(incoming.id)) {
                    ['title', 'coreRule', 'mechanics', 'trapsAndFixes', 'checklist', 'milestones', 'stage', 'pinned', 'parentId', 'domainId', 'updatedAt']
                        .forEach(key => { incoming[key] = previous[key]; });
                }
                nodes.push(incoming);
            });
            constellationState.nodes = nodes;
            _constellationPersistLocalCache();
            renderConstellationView({ skipDrawer: true });
        }, error => {
            constellationState.localOnly = true;
        });
        constellationState.listeners.push(nodeUnsub);
    } catch (e) {
        constellationState.localOnly = true;
    }
}


// ----------------------------------------------------------------------------
// ONE-TIME LOCAL → FIRESTORE MIGRATION (nothing already created is lost)
// ----------------------------------------------------------------------------

function _constellationMigrationFlagKey(user) {
    return `${CONSTELLATION_LOCAL_PREFIX}_migrated_${user}`;
}

function _constellationHasMigrated(user) {
    if (!user) return true;
    const settings = _constellationEffectiveSettings();
    if (settings && settings.constellationMigratedAt) return true;
    if (typeof localStorage === 'undefined') return false;
    try { return localStorage.getItem(_constellationMigrationFlagKey(user)) === 'true'; } catch (e) { return false; }
}

/**
 * Copies this device's Constellation into Firestore exactly once — only when
 * the signed-in operator's server-side domains collection is still empty.
 * Returns true when the in-memory local copy must be preserved (migration
 * queued or already in flight), so the empty echo never clears the canvas.
 */
function _constellationSeedFromLocalOnce(user) {
    if (!user || user !== constellationState.user) return false;
    if (constellationState.migrationPending) return true;
    if (constellationState.migrationChecked) return false;
    constellationState.migrationChecked = true;
    // Spectators and signed-out scopes never write.
    if (!_constellationIsSelf() || _constellationReadOnly()) return false;
    if (!_constellationFirestoreReady() || typeof db.batch !== 'function') return false;
    if (_constellationHasMigrated(user)) return false;

    const local = constellationState.pendingLocal || _constellationReadLocal(user);
    const domains = (local && Array.isArray(local.domains)) ? local.domains : [];
    const nodes = (local && Array.isArray(local.nodes)) ? local.nodes : [];
    if (!domains.length) {
        // Nodes without a domain cannot be attached to anything — keep them.
        if (nodes.length) constellationState.migrationKeepLocal = true;
        return false;
    }
    constellationState.migrationPending = true;
    _constellationMigrateLocalState(user, domains, nodes)
        .catch(() => { constellationState.migrationKeepLocal = true; })
        .finally(() => { constellationState.migrationPending = false; });
    return true;
}

/** Single-batch hand-off (chunked only if a map ever exceeds 450 writes). */
async function _constellationMigrateLocalState(user, domains, nodes) {
    const domainIds = new Set(domains.map(domain => domain.id));
    const operations = [
        ...domains.map(domain => ({ collection: 'skillDomains', id: domain.id, data: _constellationDomainDoc(domain, user) })),
        ...nodes
            .filter(node => node && node.id && domainIds.has(node.domainId))
            .map(node => ({ collection: 'skillNodes', id: node.id, data: _constellationNodeDoc(node, user) }))
    ];
    const stamp = new Date().toISOString();
    for (let index = 0; index < operations.length; index += 450) {
        const batch = db.batch();
        operations.slice(index, index + 450).forEach(operation => {
            batch.set(db.collection(operation.collection).doc(operation.id), { ...operation.data, migratedAt: stamp }, { merge: true });
        });
        await batch.commit();
    }
    await _constellationMarkMigrated(user);
}

/** Marks the hand-off in both the fast local cache and the settings document. */
async function _constellationMarkMigrated(user) {
    if (!user) return;
    try { localStorage.setItem(_constellationMigrationFlagKey(user), 'true'); } catch (e) {}
    if (!_constellationFirestoreReady()) return;
    try {
        await db.collection('settings').doc(user).set({ constellationMigratedAt: new Date().toISOString() }, { merge: true });
    } catch (e) {}
}


// ----------------------------------------------------------------------------
// WRITE PIPELINE — optimistic state, debounced text, atomic batches
// ----------------------------------------------------------------------------

function _constellationNodeDoc(node, user = constellationState.user) {
    const now = new Date().toISOString();
    return {
        user: user,
        domainId: node.domainId,
        parentId: node.parentId || null,
        title: node.title,
        coreRule: node.coreRule || '',
        mechanics: node.mechanics || '',
        checklist: node.checklist || [],
        trapsAndFixes: node.trapsAndFixes || '',
        stage: constellationNormalizeStage(node.stage),
        pinned: Boolean(node.pinned),
        milestones: node.milestones || [],
        createdAt: node.createdAt || now,
        updatedAt: node.updatedAt || now
    };
}

function _constellationDomainDoc(domain, user = constellationState.user) {
    return {
        user: user,
        name: domain.name,
        accentColor: domain.accentColor,
        order: domain.order,
        createdAt: domain.createdAt || new Date().toISOString()
    };
}

function _constellationCanEdit(showMessage = true) {
    if (!constellationState.enabled) return false;
    if (constellationState.readOnly || !_constellationIsSelf()) {
        if (showMessage && typeof showToast === 'function') {
            const name = (typeof getUserDisplayName === 'function') ? getUserDisplayName(_constellationUser()) : _constellationUser();
            showToast({
                title: '🔒 Read-only',
                subtitle: `${escapeHtml(name)} · view only`,
                icon: '🔒',
                tier: 'silver',
                duration: 2200
            });
        }
        return false;
    }
    return true;
}

async function _constellationWriteDoc(collectionName, id, payload) {
    if (!_constellationFirestoreReady()) {
        constellationState.localOnly = true;
        return false;
    }
    try {
        await db.collection(collectionName).doc(id).set(payload, { merge: true });
        constellationState.localOnly = false;
        return true;
    } catch (e) {
        constellationState.localOnly = true;
        return false;
    }
}

function _constellationCancelSave(nodeId) {
    const timer = constellationState.saveTimers.get(nodeId);
    if (timer) clearTimeout(timer);
    constellationState.saveTimers.delete(nodeId);
}

function _constellationQueueNodeSave(nodeId) {
    _constellationCancelSave(nodeId);
    const timer = setTimeout(() => {
        constellationState.saveTimers.delete(nodeId);
        const node = _constellationFindNode(nodeId);
        if (node) _constellationPersistNode(node, { immediate: true });
    }, 500);
    constellationState.saveTimers.set(nodeId, timer);
}

async function _constellationPersistNode(node, options = {}) {
    if (!node) return false;
    _constellationPersistLocalCache();
    // Capture the owner before the await so a mid-flight user switch can never
    // stamp this node with the next user's id.
    const nodeUser = constellationState.user;
    const ok = await _constellationWriteDoc('skillNodes', node.id, _constellationNodeDoc(node, nodeUser));
    if (constellationState.user !== nodeUser) return ok;
    _constellationPersistLocalCache();
    return ok;
}

function _constellationFlushSaves() {
    constellationState.saveTimers.forEach((timer, nodeId) => {
        clearTimeout(timer);
        const node = _constellationFindNode(nodeId);
        if (node) _constellationPersistNode(node, { immediate: true });
    });
    constellationState.saveTimers.clear();
}


async function _constellationCommitNodePlan(plan) {
    if (!plan || !plan.valid) return false;
    if (!_constellationFirestoreReady() || typeof db.batch !== 'function') {
        constellationState.localOnly = true;
        return false;
    }
    const stamp = new Date().toISOString();
    const updates = constellationPlanUpdates(plan);
    const operations = [
        ...updates.map(update => ({ type: 'update', id: update.id, parentId: update.parentId })),
        ...plan.deleteIds.map(id => ({ type: 'delete', id }))
    ];
    // Firestore caps batches at 500 writes; personal maps stay well below this.
    const chunks = [];
    for (let i = 0; i < operations.length; i += 450) chunks.push(operations.slice(i, i + 450));
    try {
        for (const chunk of chunks) {
            const batch = db.batch();
            chunk.forEach(operation => {
                const ref = db.collection('skillNodes').doc(operation.id);
                if (operation.type === 'update') batch.update(ref, { parentId: operation.parentId, updatedAt: stamp });
                else batch.delete(ref);
            });
            await batch.commit();
        }
        constellationState.localOnly = false;
        return true;
    } catch (e) {
        constellationState.localOnly = true;
        return false;
    }
}

async function _constellationCommitDomainDelete(domainId, nodeIds) {
    if (!_constellationFirestoreReady() || typeof db.batch !== 'function') {
        constellationState.localOnly = true;
        return false;
    }
    const operations = [{ type: 'domain', id: domainId }, ...nodeIds.map(id => ({ type: 'node', id }))];
    const chunks = [];
    for (let i = 0; i < operations.length; i += 450) chunks.push(operations.slice(i, i + 450));
    try {
        for (const chunk of chunks) {
            const batch = db.batch();
            chunk.forEach(operation => {
                if (operation.type === 'domain') batch.delete(db.collection('skillDomains').doc(operation.id));
                else batch.delete(db.collection('skillNodes').doc(operation.id));
            });
            await batch.commit();
        }
        constellationState.localOnly = false;
        return true;
    } catch (e) {
        constellationState.localOnly = true;
        return false;
    }
}

// ----------------------------------------------------------------------------
// FORGE TOGGLE (opt-in) + hash safety
// ----------------------------------------------------------------------------

async function handleToggleConstellation(isChecked) {
    const checkbox = (typeof $ === 'function') ? $('setting-enable-constellation') : null;
    if (typeof loggedInUser !== 'undefined' && loggedInUser !== viewedUser) {
        if (checkbox) checkbox.checked = Boolean(userSettings && userSettings.enableConstellation === true);
        return;
    }
    const enabled = Boolean(isChecked);
    if (typeof userSettings !== 'undefined' && userSettings) userSettings.enableConstellation = enabled;
    // Fast local mirror first, then the authoritative Firestore settings write.
    _constellationWriteSettingCache(typeof loggedInUser !== 'undefined' ? loggedInUser : null, enabled);
    if (typeof duoPresenceData !== 'undefined' && duoPresenceData && duoPresenceData[loggedInUser]) {
        duoPresenceData[loggedInUser].settings = duoPresenceData[loggedInUser].settings || {};
        duoPresenceData[loggedInUser].settings.enableConstellation = enabled;
    }

    if (typeof persistUserSettingsPatch === 'function') {
        try { await persistUserSettingsPatch({ enableConstellation: enabled }); } catch (e) {}
    } else if (typeof db !== 'undefined' && db && loggedInUser) {
        try { await db.collection('settings').doc(loggedInUser).set({ enableConstellation: enabled }, { merge: true }); } catch (e) {}
    }

    if (typeof playTone === 'function') playTone('save');

    if (enabled) {
        constellationState.enabled = false;
        constellationState.subscribed = false;
        // Route first, then initialize + reveal so the sidebar fade-in survives
        // the router's className refresh.
        if (typeof switchTab === 'function') switchTab('constellation');
        constellationHandleSettingsChange();
        if (typeof showToast === 'function') {
            showToast({
                title: '✦ Constellation',
                subtitle: 'Unlocked',
                icon: '✦',
                tier: 'gold',
                duration: 2200
            });
        }
    } else {
        constellationTeardown(true);
        if (typeof showToast === 'function') {
            showToast({
                title: '🌙 Hidden',
                subtitle: 'Constellation',
                icon: '🌙',
                tier: 'silver',
                duration: 2200
            });
        }
    }
}

function _constellationHandleHashChange() {
    if (typeof window === 'undefined' || !window.location) return;
    if (window.location.hash !== '#constellation') return;
    if (!constellationIsEnabled()) {
        try { window.history.replaceState(null, '', '#chronicles'); } catch (e) {}
        if (typeof switchTab === 'function' && typeof activeTab !== 'undefined' && activeTab !== 'chronicles') switchTab('chronicles');
        return;
    }
    if (typeof switchTab === 'function' && typeof activeTab !== 'undefined' && activeTab !== 'constellation') {
        // Hash navigation is a route, not a manual tab click — leave the default.
        switchTab('constellation', { rememberPrevious: false });
    }
}

function _constellationHandleResize() {
    if (typeof activeTab === 'undefined' || activeTab !== 'constellation') return;
    if (constellationState.resizeTimer) clearTimeout(constellationState.resizeTimer);
    constellationState.resizeTimer = setTimeout(() => {
        constellationState.resizeTimer = null;
        // The viewport box and the dock rect both move with a resize.
        _constellationInvalidateViewportRect();
        if (constellationState.focusModeId) constellationFocusNode(constellationState.focusModeId, false);
        else if (constellationState.needsFit) constellationFitAll(false);
        else _constellationApplyViewportTransform(false);
        redrawConstellationEdges();
    }, 140);
}


// ----------------------------------------------------------------------------
// LIGHTWEIGHT PROMPT / CONFIRM / IMAGE MODALS
// ----------------------------------------------------------------------------

function constellationPrompt(options = {}) {
    return new Promise(resolve => {
        const modal = (typeof $ === 'function') ? $('constellation-prompt-modal') : null;
        if (!modal) { resolve(null); return; }
        constellationState.promptResolver = resolve;
        const title = $('constellation-prompt-title');
        const label = $('constellation-prompt-label');
        const input = $('constellation-prompt-input');
        if (title) title.innerText = options.title || 'Name it';
        if (label) label.innerText = options.label || 'Name';
        if (input) {
            input.value = options.value || '';
            input.placeholder = options.placeholder || 'Type a name…';
            input.maxLength = options.maxLength || 64;
        }
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
        setTimeout(() => {
            if (!input) return;
            input.focus();
            try { input.select(); } catch (e) {}
        }, 40);
    });
}

function _constellationResolvePrompt(value) {
    const resolver = constellationState.promptResolver;
    constellationState.promptResolver = null;
    const modal = (typeof $ === 'function') ? $('constellation-prompt-modal') : null;
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
    if (resolver) resolver(value);
}

function constellationSubmitPrompt(event) {
    if (event) event.preventDefault();
    const input = (typeof $ === 'function') ? $('constellation-prompt-input') : null;
    const value = input ? String(input.value || '').trim() : '';
    _constellationResolvePrompt(value || null);
}

function constellationCancelPrompt() {
    _constellationResolvePrompt(null);
}

function _constellationConfirm(options = {}) {
    return new Promise(resolve => {
        const modal = (typeof $ === 'function') ? $('constellation-confirm-modal') : null;
        const actions = (typeof $ === 'function') ? $('constellation-confirm-actions') : null;
        if (!modal || !actions) { resolve(null); return; }
        constellationState.confirmResolver = resolve;
        constellationState.confirmOptions = Array.isArray(options.options) ? options.options : [];
        constellationState.confirmSelect = Boolean(options.select);
        const title = $('constellation-confirm-title');
        const body = $('constellation-confirm-body');
        if (title) title.innerText = options.title || 'Are you sure?';
        // A single-line choice (e.g. the re-parent target) renders above the
        // buttons and is read back on resolve — one modal, one decision.
        const selectHtml = options.select
            ? `<span class="constellation-confirm-field">
                <span class="constellation-field-label">${escapeHtml(options.select.label || 'Target')}</span>
                <select id="constellation-confirm-select" class="constellation-select">${options.select.html || ''}</select>
               </span>`
            : '';
        if (body) body.innerHTML = `${options.body || ''}${selectHtml}`;
        actions.innerHTML = constellationState.confirmOptions.map((option, index) => {
            const tone = option.tone === 'danger' ? 'constellation-danger-btn' : (option.tone === 'ghost' ? 'constellation-ghost-btn' : 'constellation-primary-btn');
            return `<button type="button" onclick="constellationResolveConfirm(${index})" class="w-full text-left px-3.5 py-2.5 rounded-xl border transition-all ${tone}">
                <span class="block text-xs font-black">${escapeHtml(option.label || 'Continue')}</span>
                ${option.hint ? `<span class="block text-[10px] font-medium opacity-75 mt-0.5">${escapeHtml(option.hint)}</span>` : ''}
            </button>`;
        }).join('');
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    });
}

function constellationResolveConfirm(index) {
    const resolver = constellationState.confirmResolver;
    const option = constellationState.confirmOptions[index];
    let value = option ? (option.value === undefined ? option.label : option.value) : null;
    if (constellationState.confirmSelect && value !== null) {
        const select = (typeof document !== 'undefined') ? document.getElementById('constellation-confirm-select') : null;
        value = { choice: value, targetId: select && select.value ? select.value : null };
    }
    constellationState.confirmResolver = null;
    constellationState.confirmOptions = [];
    constellationState.confirmSelect = false;
    const modal = (typeof $ === 'function') ? $('constellation-confirm-modal') : null;
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
    if (resolver) resolver(value);
}

function _constellationCloseConfirmWithoutChoice() {
    if (!constellationState.confirmResolver) return false;
    constellationResolveConfirm(-1);
    return true;
}

function openConstellationImage(nodeId, milestoneId) {
    const node = _constellationFindNode(nodeId);
    const milestone = node && (node.milestones || []).find(item => item.id === milestoneId);
    const modal = (typeof $ === 'function') ? $('constellation-image-modal') : null;
    const image = (typeof $ === 'function') ? $('constellation-image-full') : null;
    if (!modal || !image || !milestone || !milestone.imageDataUrl) return;
    image.src = milestone.imageDataUrl;
    image.alt = `Milestone proof — ${milestone.note || node.title}`;
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
}

function closeConstellationImage(event) {
    if (event && event.stopPropagation) event.stopPropagation();
    const modal = (typeof $ === 'function') ? $('constellation-image-modal') : null;
    if (!modal) return;
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
    const image = $('constellation-image-full');
    if (image) image.removeAttribute('src');
}


// ----------------------------------------------------------------------------
// DOMAIN CRUD
// ----------------------------------------------------------------------------

/** Immediate pill highlight — repaints before the (heavier) canvas rebuild. */
function _constellationHighlightDomainPill(domainId) {
    const bar = (typeof $ === 'function') ? $('constellation-domain-pills') : null;
    if (!bar || !bar.querySelectorAll) return;
    bar.querySelectorAll('.constellation-domain-chip').forEach(chip => {
        const pill = chip.querySelector('.constellation-domain-pill');
        const isActive = Boolean(pill && pill.dataset.domainId === domainId);
        chip.classList.toggle('is-active', isActive);
        if (pill) pill.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
}

function constellationSelectDomain(domainId, event) {
    if (event && event.stopPropagation) event.stopPropagation();
    const domain = _constellationDomainById(domainId);
    if (!domain) {
        // Stale pill (domain vanished mid-click): repair the state and rebuild.
        constellationState.activeDomainId = null;
        _constellationEnsureActiveDomain();
        renderConstellationView();
        return;
    }
    const changed = constellationState.activeDomainId !== domainId;
    if (changed) {
        constellationState.activeDomainId = domainId;
        constellationState.renderedDomainId = null;
        // A deliberate switch always animates the camera to the new centre.
        constellationState.needsFit = false;
        // Strict isolation: a guide or focus frame from the previous domain
        // must never stay open.
        const selected = _constellationFindNode(constellationState.selectedNodeId);
        if (selected && selected.domainId !== domainId) {
            constellationState.selectedNodeId = null;
            constellationState.editDraft = null;
            _constellationHideDrawer();
        }
        const focused = _constellationFindNode(constellationState.focusModeId);
        if (focused && focused.domainId !== domainId) {
            constellationState.focusModeId = null;
            constellationState.selectedNodeId = null;
            _constellationRenderFocus();
        }
    }
    _constellationRememberActiveDomain();
    _constellationHighlightDomainPill(domainId);
    constellationToggleDomainMenu(null, false);
    renderConstellationView();
    if (!changed) _constellationNextFrame(() => constellationCenterCamera(true));
}

function constellationToggleDomainMenu(event, force) {
    if (event && event.stopPropagation) event.stopPropagation();
    const menu = (typeof $ === 'function') ? $('constellation-domain-menu') : null;
    if (!menu) return;
    const shouldOpen = typeof force === 'boolean' ? force : menu.classList.contains('hidden');
    menu.classList.toggle('hidden', !shouldOpen);
}

async function constellationAddDomain() {
    if (!_constellationCanEdit()) return;
    const name = await constellationPrompt({
        title: 'New Skill Domain',
        label: 'Domain name',
        placeholder: 'Illustration, Engineering, Music…'
    });
    if (!name) return;
    const order = constellationState.domains.reduce((max, domain) => Math.max(max, domain.order || 0), -1) + 1;
    const domain = constellationNormalizeDomain({
        id: _constellationGenerateId('domain'),
        name,
        accentColor: CONSTELLATION_ACCENTS[constellationState.domains.length % CONSTELLATION_ACCENTS.length],
        order,
        createdAt: new Date().toISOString()
    }, constellationState.domains.length);
    constellationState.domains.push(domain);
    constellationState.activeDomainId = domain.id;
    constellationState.renderedDomainId = null;
    constellationState.needsFit = true;
    _constellationRememberActiveDomain();
    _constellationPersistLocalCache();
    renderConstellationView();
    await _constellationWriteDoc('skillDomains', domain.id, _constellationDomainDoc(domain));
    if (typeof playTone === 'function') playTone('save');
    if (typeof showToast === 'function') {
        showToast({
            title: '✦ Domain added',
            subtitle: escapeHtml(domain.name),
            icon: '✦',
            tier: 'gold',
            duration: 2200
        });
    }
}

async function constellationRenameDomain() {
    if (!_constellationCanEdit()) return;
    const domain = _constellationActiveDomain();
    if (!domain) return;
    constellationToggleDomainMenu(null, false);
    const name = await constellationPrompt({
        title: 'Rename Domain',
        label: 'Domain name',
        value: domain.name,
        placeholder: 'Domain name'
    });
    if (!name || name === domain.name) return;
    domain.name = name;
    _constellationPersistLocalCache();
    renderConstellationView();
    await _constellationWriteDoc('skillDomains', domain.id, { name, user: constellationState.user });
    if (typeof playTone === 'function') playTone('save');
    if (typeof showToast === 'function') {
        showToast({ title: '✎ Renamed', subtitle: escapeHtml(name), icon: '✦', tier: 'silver', duration: 2000 });
    }
}

async function constellationRequestDeleteDomain() {
    if (!_constellationCanEdit()) return;
    const domain = _constellationActiveDomain();
    if (!domain) return;
    constellationToggleDomainMenu(null, false);
    const nodeIds = constellationPlanDomainDelete(constellationState.nodes, domain.id);
    const choice = await _constellationConfirm({
        title: `Delete “${domain.name}”?`,
        body: `<strong class="text-slate-200">${nodeIds.length}</strong> breakthrough${nodeIds.length === 1 ? '' : 's'} removed with it`,
        options: [
            { value: 'delete', label: 'Delete domain', hint: 'Cannot be undone', tone: 'danger' },
            { value: null, label: 'Cancel', tone: 'ghost' }
        ]
    });
    if (choice !== 'delete') return;

    nodeIds.forEach(id => _constellationCancelSave(id));
    if (nodeIds.includes(constellationState.selectedNodeId)) {
        constellationState.selectedNodeId = null;
        _constellationHideDrawer();
    }
    const deleted = new Set(nodeIds);
    constellationState.nodes = constellationState.nodes.filter(node => !deleted.has(node.id));
    constellationState.domains = constellationState.domains.filter(item => item.id !== domain.id);
    constellationState.activeDomainId = null;
    constellationState.renderedDomainId = null;
    constellationState.needsFit = true;
    _constellationEnsureActiveDomain();
    _constellationRememberActiveDomain();
    _constellationPersistLocalCache();
    renderConstellationView();
    await _constellationCommitDomainDelete(domain.id, nodeIds);
    if (typeof playTone === 'function') playTone('delete');
    if (typeof showToast === 'function') {
        showToast({
            title: '🗑 Domain deleted',
            subtitle: `${nodeIds.length} removed`,
            icon: '🗑',
            tier: 'bronze',
            duration: 2400
        });
    }
}


// ----------------------------------------------------------------------------
// NODE CRUD
// ----------------------------------------------------------------------------

async function constellationOpenCreateRoot() {
    if (!_constellationCanEdit()) return;
    if (!constellationState.domains.length) {
        const domainName = await constellationPrompt({
            title: 'Start Your Constellation',
            label: 'Name your first domain',
            value: 'Illustration',
            placeholder: 'Illustration, Engineering, Music…'
        });
        if (!domainName) return;
        const domain = constellationNormalizeDomain({
            id: _constellationGenerateId('domain'),
            name: domainName,
            accentColor: CONSTELLATION_ACCENTS[0],
            order: 0,
            createdAt: new Date().toISOString()
        }, 0);
        constellationState.domains.push(domain);
        constellationState.activeDomainId = domain.id;
        _constellationRememberActiveDomain();
        _constellationPersistLocalCache();
        await _constellationWriteDoc('skillDomains', domain.id, _constellationDomainDoc(domain));
        await _constellationCreateNode(null, 'First breakthrough');
        return;
    }
    const title = await constellationPrompt({
        title: 'New Breakthrough',
        label: 'Breakthrough title',
        placeholder: 'e.g. Values before rendering'
    });
    if (!title) return;
    await _constellationCreateNode(null, title);
}

async function _constellationCreateNode(parentId, presetTitle) {
    if (!_constellationCanEdit()) return null;
    const domain = _constellationActiveDomain();
    if (!domain) {
        if (typeof showToast === 'function') {
            showToast({ title: '✦ Pick a domain', subtitle: '', icon: '✦', tier: 'silver', duration: 2200 });
        }
        return null;
    }
    const now = new Date().toISOString();
    const node = constellationNormalizeNode({
        id: _constellationGenerateId('node'),
        domainId: domain.id,
        parentId: parentId || null,
        title: presetTitle || 'New breakthrough',
        stage: 1,
        pinned: false,
        checklist: [],
        milestones: [],
        createdAt: now,
        updatedAt: now
    }, constellationState.nodes.length);
    constellationState.nodes.push(node);
    constellationState.focusNodeId = node.id;
    _constellationPersistLocalCache();
    renderConstellationView();
    await _constellationWriteDoc('skillNodes', node.id, _constellationNodeDoc(node));
    // A brand-new node opens straight into Edit Mode so the title can be typed.
    openConstellationNode(node.id, { edit: true });
    if (typeof playTone === 'function') playTone('save');
    return node;
}

async function constellationSprout(event, parentId) {
    if (event && (event.stopPropagation || event.preventDefault)) {
        event.stopPropagation();
        event.preventDefault();
    }
    if (!_constellationCanEdit()) return;
    const parent = _constellationFindNode(parentId);
    if (!parent) return;
    await _constellationCreateNode(parent.id, 'New branch');
}

/** Bottom-rim `✎` — opens the flat Edit Modal straight on this node. */
function constellationEditNode(event, nodeId) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (event && event.preventDefault) event.preventDefault();
    if (!_constellationCanEdit()) return;
    const node = _constellationFindNode(nodeId);
    if (!node) return;
    if (constellationState.reparent) _constellationCancelReparent();
    constellationState.selectedNodeId = node.id;
    constellationState.editDraft = _constellationStartDraft(node);
    _constellationRenderDrawer();
    _constellationShowDrawer();
    _constellationRenderFocus();
    _constellationNextFrame(() => {
        const input = document.querySelector('.constellation-drawer-body .constellation-input.is-title');
        if (!input) return;
        try { input.focus(); input.select(); } catch (e) {}
    });
}

/** Bottom-rim `🗑` — the existing smart delete confirmation, untouched. */
function constellationDeleteNode(event, nodeId) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (event && event.preventDefault) event.preventDefault();
    if (!_constellationCanEdit()) return;
    const node = _constellationFindNode(nodeId);
    if (!node) return;
    constellationState.selectedNodeId = node.id;
    constellationRequestDeleteNode();
}

async function constellationTogglePin() {
    if (!_constellationCanEdit()) return;
    const node = _constellationFindNode(constellationState.selectedNodeId);
    if (!node) return;
    if (!node.pinned) {
        const pinnedInDomain = _constellationNodesForDomain(node.domainId).filter(item => item.pinned && item.id !== node.id);
        if (pinnedInDomain.length >= CONSTELLATION_MAX_PINNED) {
            if (typeof showToast === 'function') {
                showToast({
                    title: '✦ Max 2 pinned',
                    subtitle: '',
                    icon: '✦',
                    tier: 'silver',
                    duration: 2200
                });
            }
            return;
        }
    }
    node.pinned = !node.pinned;
    node.updatedAt = new Date().toISOString();
    renderConstellationView();
    await _constellationPersistNode(node, { immediate: true });
    if (typeof playTone === 'function') playTone('save');
}


/** Grouped `Center (Root)` + valid targets — shared by Edit Mode and Delete. */
function _constellationParentSelectOptions(nodes, nodeId, selectedId) {
    const candidates = constellationParentCandidates(nodes, nodeId);
    const groups = new Map();
    candidates.forEach(candidate => {
        const stage = constellationNormalizeStage(candidate.stage);
        if (!groups.has(stage)) groups.set(stage, []);
        groups.get(stage).push(candidate);
    });
    const html = [`<option value=""${selectedId ? '' : ' selected'}>Center (Root)</option>`];
    Array.from(groups.keys()).sort((a, b) => a - b).forEach(stage => {
        html.push(`<optgroup label="${escapeHtml(constellationStageMeta(stage).name)}">`);
        groups.get(stage).forEach(candidate => {
            html.push(`<option value="${escapeHtml(candidate.id)}"${candidate.id === selectedId ? ' selected' : ''}>${escapeHtml(candidate.title)}</option>`);
        });
        html.push('</optgroup>');
    });
    return html.join('');
}

async function constellationRequestDeleteNode() {
    if (!_constellationCanEdit()) return;
    const node = _constellationFindNode(constellationState.selectedNodeId);
    if (!node) return;

    const children = constellationState.nodes.filter(item => item && item.parentId === node.id && item.id !== node.id && item.domainId === node.domainId);
    let plan = null;

    if (children.length) {
        const descendants = constellationCollectDescendantIds(constellationState.nodes, node.id);
        // Pre-select a same-tier sibling; otherwise the branch returns to Center.
        const sibling = constellationState.nodes.find(item => item
            && item.id !== node.id
            && item.domainId === node.domainId
            && (item.parentId || null) === (node.parentId || null));
        const branchOptions = [
            { value: 'reparent', label: 'Re-assign', hint: 'Keep branch', tone: 'primary' }
        ];
        if (children.length >= 2) {
            branchOptions.push({ value: 'promote', label: 'Promote', hint: 'Oldest child' });
        }
        branchOptions.push(
            { value: 'branch', label: 'Delete branch', hint: `${descendants.length + 1} nodes`, tone: 'danger' },
            { value: null, label: 'Cancel', tone: 'ghost' }
        );
        const result = await _constellationConfirm({
            title: `Delete “${node.title}”?`,
            body: `<strong class="text-slate-200">${children.length}</strong> child branch${children.length === 1 ? '' : 'es'} · ${descendants.length} below`,
            select: {
                label: 'Re-assign to',
                html: _constellationParentSelectOptions(constellationState.nodes, node.id, sibling ? sibling.id : '')
            },
            options: branchOptions
        });
        if (!result || !result.choice) return;
        plan = constellationPlanNodeDelete(constellationState.nodes, node.id, result.choice, result.targetId);
    } else {
        const result = await _constellationConfirm({
            title: `Delete “${node.title}”?`,
            body: 'Only this breakthrough is removed.',
            options: [
                { value: 'reparent', label: 'Delete', hint: 'Cannot be undone', tone: 'danger' },
                { value: null, label: 'Cancel', tone: 'ghost' }
            ]
        });
        if (!result) return;
        plan = constellationPlanNodeDelete(constellationState.nodes, node.id, 'reparent');
    }

    if (!plan || !plan.valid) return;
    const stamp = new Date().toISOString();
    const deleted = new Set(plan.deleteIds);
    const focusGone = constellationState.focusModeId && deleted.has(constellationState.focusModeId);
    if (focusGone) {
        constellationState.focusModeId = null;
    }
    if (deleted.has(constellationState.selectedNodeId)) {
        _constellationCancelSave(node.id);
        constellationState.selectedNodeId = null;
        constellationState.editDraft = null;
        _constellationHideDrawer();
    }
    if (focusGone) _constellationRenderFocus();
    constellationState.nodes = constellationState.nodes.filter(item => !deleted.has(item.id));
    const planUpdates = constellationPlanUpdates(plan);
    planUpdates.forEach(update => {
        const child = _constellationFindNode(update.id);
        if (child) { child.parentId = update.parentId; child.updatedAt = stamp; }
    });
    _constellationPersistLocalCache();
    renderConstellationView();
    if (plan.updateIds.length) {
        _constellationNextFrame(() => {
            plan.updateIds.forEach(id => _constellationFlashNode(id));
        });
    }
    await _constellationCommitNodePlan(plan);
    if (typeof playTone === 'function') playTone('delete');

    if (typeof showToast === 'function') {
        const parentTitle = plan.reparentTo ? ((_constellationFindNode(plan.reparentTo) || {}).title || 'root') : 'root';
        const promotedTitle = plan.promotedId ? ((_constellationFindNode(plan.promotedId) || {}).title || 'root') : null;
        const subtitle = plan.mode === 'branch'
            ? `${plan.deleteIds.length} removed`
            : plan.mode === 'promote' && promotedTitle
                ? `${plan.updates.length} kept · ${promotedTitle}`
                : plan.updateIds.length
                    ? `${plan.updateIds.length} re-attached → ${parentTitle}`
                    : `${plan.deleteIds.length} removed`;
        showToast({ title: '🗑 Deleted', subtitle, icon: '🗑', tier: 'bronze', duration: 2400 });
    }
}


// ----------------------------------------------------------------------------
// VIEW RENDERING — full-viewport canvas, floating HUD, radial orbits
// ----------------------------------------------------------------------------

const CONSTELLATION_ACCENT_COLORS = Object.freeze({
    gold: '#f59e0b',
    sky: '#38bdf8',
    emerald: '#10b981',
    rose: '#f472b6',
    violet: '#a78bfa',
    teal: '#14b8a6'
});

function _constellationAccentColor(token) {
    return CONSTELLATION_ACCENT_COLORS[constellationNormalizeAccent(token)] || CONSTELLATION_ACCENT_COLORS.gold;
}

function _constellationJsArg(value) {
    return escapeHtml(JSON.stringify(String(value == null ? '' : value)));
}

function _constellationNextFrame(callback) {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => callback());
    else setTimeout(callback, 16);
}

function _constellationPrefersReducedMotion() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches === true; } catch (e) { return false; }
}

/**
 * Records the tab the operator is leaving so Constellation's ✕ can return there.
 * Route-driven switches (`#constellation` on load) skip this, which leaves the
 * default chronicle deck in place.
 */
function constellationRememberPreviousTab(tabId) {
    const normalized = constellationNormalizeTabId(tabId);
    if (!normalized) return false;
    constellationState.previousActiveTab = normalized;
    return true;
}

/** Safe ✕ destination — always a real, non-Constellation tab id. */
function constellationPreviousTab() {
    return constellationNormalizeTabId(constellationState.previousActiveTab) || CONSTELLATION_DEFAULT_TAB;
}

/** Leaves the full-bleed canvas without losing unsaved edits. */
function constellationExit() {
    if (constellationState.saveTimers.size) _constellationFlushSaves();
    closeConstellationDrawer();
    constellationState.focusModeId = null;
    constellationState.selectedNodeId = null;
    _constellationRenderFocus();
    // Return to the tab that opened the map — never a hardcoded destination.
    const returnTab = constellationPreviousTab();
    if (typeof switchTab === 'function') switchTab(returnTab);
}

/**
 * Rebuilds every parent → child connector directly from the radial layout
 * coordinates — never from rendered DOM boxes. Positions are card *centres* in
 * stage space, so lines stay locked dead-centre at every zoom/pan and no pointer
 * handler ever triggers a layout read or an SVG re-measure.
 *
 * Focus Mode "highways" are pure class toggles (_constellationApplyEdgeFocus),
 * so selecting a node never rebuilds this layer. Each connector carries 1–2
 * neural energy pulses that ride the same geometry with a negative start delay,
 * so they are already mid-flight instead of snapping back on every rebuild.
 * Glow comes from a wide low-alpha stroke plus radialGradient pulse halos — no
 * SVG/Gaussian filters are ever applied to the canvas.
 */
function redrawConstellationEdges() {
    if (typeof document === 'undefined') return;
    const svg = (typeof $ === 'function') ? $('constellation-edges') : null;
    const stageEl = (typeof $ === 'function') ? $('constellation-stage') : null;
    if (!svg || !stageEl) return;
    // The connector layer must live inside the same transformed stage.
    if (svg.parentNode !== stageEl) return;

    const activeDomainId = constellationState.activeDomainId;
    const nodeById = new Map();
    (constellationState.nodes || []).forEach(node => {
        if (node && node.id && !nodeById.has(node.id)) nodeById.set(node.id, node);
    });

    const layout = constellationState.layout;
    const padding = CONSTELLATION_PADDING;
    const edges = [];
    if (layout && layout.positions && typeof layout.positions.forEach === 'function') {
        layout.positions.forEach((pos, nodeId) => {
            const node = nodeById.get(nodeId);
            if (!node || !node.parentId || node.parentId === nodeId) return;
            const parent = nodeById.get(node.parentId);
            const parentPos = layout.positions.get(node.parentId);
            if (!parent || !parentPos) return;
            // Strict isolation — a stray card from another domain can never draw.
            if (activeDomainId && (node.domainId !== activeDomainId || parent.domainId !== activeDomainId)) return;
            edges.push({
                childId: nodeId,
                parentId: node.parentId,
                childStage: constellationNormalizeStage(node.stage),
                parentStage: constellationNormalizeStage(parent.stage),
                x1: _constellationRound(padding + parentPos.x),
                y1: _constellationRound(padding + parentPos.y),
                x2: _constellationRound(padding + pos.x),
                y2: _constellationRound(padding + pos.y)
            });
        });
    }

    // Geometry only: selection/hover changes toggle classes instead of rebuilding.
    const signature = edges
        .map(edge => `${edge.childId}:${edge.x1},${edge.y1}>${edge.x2},${edge.y2}@${edge.childStage}${edge.parentStage}`)
        .join('|');
    if (signature === constellationState.edgeSignature) {
        _constellationApplyEdgeFocus();
        return;
    }
    constellationState.edgeSignature = signature;

    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!edges.length) return;

    const ownerDocument = svg.ownerDocument || document;
    const fragment = ownerDocument.createDocumentFragment();
    fragment.appendChild(_constellationEdgeGradientDefs(ownerDocument));
    edges.forEach(edge => {
        const warm = edge.childStage >= 3;
        const keystone = edge.childStage >= 4;
        const unit = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'g');
        unit.setAttribute('class', keystone ? 'constellation-edge-unit is-keystone'
            : (warm ? 'constellation-edge-unit is-warm' : 'constellation-edge-unit'));
        unit.setAttribute('data-parent-id', String(edge.parentId));
        unit.setAttribute('data-child-id', String(edge.childId));

        const glow = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'line');
        glow.setAttribute('class', 'constellation-edge-glow');

        const line = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'line');
        line.setAttribute('class', keystone ? 'constellation-edge is-keystone'
            : (warm ? 'constellation-edge is-warm' : 'constellation-edge'));

        [glow, line].forEach(el => {
            el.setAttribute('x1', String(edge.x1));
            el.setAttribute('y1', String(edge.y1));
            el.setAttribute('x2', String(edge.x2));
            el.setAttribute('y2', String(edge.y2));
        });
        unit.appendChild(glow);
        unit.appendChild(line);

        const path = `M ${edge.x1} ${edge.y1} L ${edge.x2} ${edge.y2}`;
        constellationPulseSpecs(edge.childId).forEach(spec => {
            unit.appendChild(_constellationCreatePulse(ownerDocument, spec, warm, path));
        });

        // 22px transparent ribbon on the exact line. It exists for every
        // connector but only accepts pointer events while armed for the focused
        // node, so Focus Mode changes never have to rebuild the SVG layer.
        const hit = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'line');
        hit.setAttribute('class', 'constellation-edge-hit');
        hit.setAttribute('x1', String(edge.x1));
        hit.setAttribute('y1', String(edge.y1));
        hit.setAttribute('x2', String(edge.x2));
        hit.setAttribute('y2', String(edge.y2));
        hit.addEventListener('mouseenter', () => {
            if (!hit.classList.contains('is-armed')) return;
            line.classList.add('is-highway-hover');
            unit.classList.add('is-highway-hover');
            const targetId = _constellationHighwayTargetId(edge.parentId, edge.childId);
            if (targetId) _constellationHoverHighway(targetId, true);
        });
        hit.addEventListener('mouseleave', () => {
            line.classList.remove('is-highway-hover');
            unit.classList.remove('is-highway-hover');
            const targetId = _constellationHighwayTargetId(edge.parentId, edge.childId);
            if (targetId) _constellationHoverHighway(targetId, false);
        });
        unit.appendChild(hit);

        fragment.appendChild(unit);
    });
    svg.appendChild(fragment);
    _constellationApplyEdgeFocus();
}

/** One radialGradient per pulse temperature — the glow without any filter. */
function _constellationEdgeGradientDefs(ownerDocument) {
    const defs = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'defs');
    const gradient = (id, stops) => {
        const node = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'radialGradient');
        node.setAttribute('id', id);
        node.setAttribute('cx', '50%');
        node.setAttribute('cy', '50%');
        node.setAttribute('r', '50%');
        stops.forEach(stop => {
            const el = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'stop');
            el.setAttribute('offset', stop[0]);
            el.setAttribute('stop-color', stop[1]);
            el.setAttribute('stop-opacity', String(stop[2]));
            node.appendChild(el);
        });
        return node;
    };
    defs.appendChild(gradient('constellation-pulse-cool', [
        ['0%', '#f0f9ff', 1],
        ['38%', '#7dd3fc', 0.88],
        ['72%', '#38bdf8', 0.26],
        ['100%', '#38bdf8', 0]
    ]));
    defs.appendChild(gradient('constellation-pulse-warm', [
        ['0%', '#fffbeb', 1],
        ['38%', '#fcd34d', 0.92],
        ['72%', '#f59e0b', 0.3],
        ['100%', '#f59e0b', 0]
    ]));
    return defs;
}

/**
 * One pulse = a soft gradient halo plus a crisp core riding the exact connector
 * path via a single `animateMotion` on the group (no per-circle motion nodes).
 */
function _constellationCreatePulse(ownerDocument, spec, warm, path) {
    const group = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'g');
    group.setAttribute('class', warm ? 'constellation-pulse-group is-warm' : 'constellation-pulse-group');
    const fill = warm ? 'url(#constellation-pulse-warm)' : 'url(#constellation-pulse-cool)';
    ['halo', 'core'].forEach(kind => {
        const circle = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'circle');
        circle.setAttribute('class', kind === 'halo'
            ? 'constellation-pulse-halo'
            : (warm ? 'constellation-pulse is-warm' : 'constellation-pulse is-cool'));
        circle.setAttribute('cx', '0');
        circle.setAttribute('cy', '0');
        circle.setAttribute('r', String(kind === 'halo' ? _constellationRound(spec.r * 2.6) : spec.r));
        circle.setAttribute('fill', fill);
        group.appendChild(circle);
    });
    const motion = ownerDocument.createElementNS(CONSTELLATION_SVG_NS, 'animateMotion');
    motion.setAttribute('dur', `${spec.dur}s`);
    motion.setAttribute('begin', `${spec.begin}s`);
    motion.setAttribute('repeatCount', 'indefinite');
    motion.setAttribute('path', path);
    motion.setAttribute('calcMode', 'linear');
    group.appendChild(motion);
    return group;
}

/** Far end of a connector relative to the focused node, or null. */
function _constellationHighwayTargetId(parentId, childId) {
    const focusedId = _constellationFocusedId();
    if (!focusedId) return null;
    if (parentId === focusedId) return childId || null;
    if (childId === focusedId) return parentId || null;
    return null;
}

/**
 * Focus Mode highways as pure class toggles on the existing SVG elements: the
 * connector layer is never rebuilt for a selection change.
 */
function _constellationApplyEdgeFocus() {
    const svg = (typeof $ === 'function') ? $('constellation-edges') : null;
    if (!svg || !svg.querySelectorAll) return;
    const focusedId = _constellationFocusedId();
    svg.querySelectorAll('.constellation-edge-unit').forEach(unit => {
        const parentId = unit.getAttribute('data-parent-id');
        const childId = unit.getAttribute('data-child-id');
        const highway = Boolean(focusedId) && (parentId === focusedId || childId === focusedId);
        unit.classList.toggle('is-highway', highway);
        if (!highway) unit.classList.remove('is-highway-hover');
        const line = unit.querySelector('.constellation-edge');
        if (line) {
            line.classList.toggle('is-highway', highway);
            if (!highway) line.classList.remove('is-highway-hover');
        }
        const hit = unit.querySelector('.constellation-edge-hit');
        if (hit) {
            hit.classList.toggle('is-armed', highway);
            const targetId = highway ? (parentId === focusedId ? childId : parentId) : null;
            if (targetId) hit.setAttribute('data-target-node-id', targetId);
            else hit.removeAttribute('data-target-node-id');
        }
    });
}

/**
 * The stage box is the only thing that can move a card; layout positions drive
 * the connector geometry itself, so no per-card observation is needed.
 */
function _constellationSyncEdgeObserver() {
    if (typeof ResizeObserver !== 'function') return;
    const stageEl = (typeof $ === 'function') ? $('constellation-stage') : null;
    if (!stageEl) return;
    if (!constellationState.edgeObserver) {
        constellationState.edgeObserver = new ResizeObserver(() => _constellationNextFrame(redrawConstellationEdges));
    }
    const observer = constellationState.edgeObserver;
    (constellationState.observedEdgeTargets || []).forEach(el => {
        try { observer.unobserve(el); } catch (e) {}
    });
    try { observer.observe(stageEl); } catch (e) {}
    constellationState.observedEdgeTargets = [stageEl];
}

function _constellationTeardownEdgeObserver() {
    if (constellationState.edgeObserver) {
        try { constellationState.edgeObserver.disconnect(); } catch (e) {}
        constellationState.edgeObserver = null;
    }
    constellationState.observedEdgeTargets = [];
}

function renderConstellationView(options = {}) {
    const view = (typeof $ === 'function') ? $('view-constellation') : null;
    if (!view) return;
    if (!constellationIsEnabled()) return;
    // The view was hidden (0×0) until now — re-measure lazily on first use.
    _constellationInvalidateViewportRect();
    _constellationEnsureActiveDomain();
    _constellationRenderDomainBar();
    _constellationRenderFilters();
    _constellationRenderCanvas();

    const readOnly = _constellationReadOnly();
    ['constellation-create-root-btn', 'constellation-add-domain-btn'].forEach(id => {
        const el = $(id);
        if (el) el.classList.toggle('hidden', readOnly);
    });
    // The centred modal is Edit Mode only — repaint it from the live draft.
    if (constellationState.editDraft && !options.skipDrawer) _constellationRenderDrawer();
}

function _constellationRenderDomainBar() {
    const bar = (typeof $ === 'function') ? $('constellation-domain-pills') : null;
    if (!bar) return;
    const activeId = constellationState.activeDomainId;
    const readOnly = _constellationReadOnly();
    bar.innerHTML = constellationState.domains.map(domain => {
        const isActive = domain.id === activeId;
        const accent = _constellationAccentColor(domain.accentColor);
        return `<div class="constellation-domain-chip ${isActive ? 'is-active' : ''}" data-accent="${escapeHtml(domain.accentColor)}" style="--constellation-accent:${accent}">
            <button type="button" class="constellation-domain-pill" data-domain-id="${escapeHtml(domain.id)}" onclick="constellationSelectDomain(${_constellationJsArg(domain.id)}, event)" aria-pressed="${isActive}">
                <span class="constellation-domain-dot" aria-hidden="true"></span>
                <span class="constellation-domain-name">${escapeHtml(domain.name)}</span>
            </button>
            ${isActive && !readOnly ? `<button type="button" class="constellation-domain-menu-btn" onclick="constellationToggleDomainMenu(event)" aria-label="Domain options">⋯</button>` : ''}
        </div>`;
    }).join('');
}

function _constellationRenderFilters() {
    const search = (typeof $ === 'function') ? $('constellation-search') : null;
    if (search && document.activeElement !== search) search.value = constellationState.search;
    const select = (typeof $ === 'function') ? $('constellation-stage-filter') : null;
    if (select && select.value !== constellationState.stageFilter) {
        select.value = constellationState.stageFilter;
    }
}

/**
 * Search / stage-filter changes only ever toggle classes on cards that are
 * already in the DOM — the canvas is never rebuilt, so typing stays at 60fps.
 * Matching cards get `.is-stage-match`, everything else fades out gently.
 */
function _constellationApplyNodeClasses() {
    const nodesEl = (typeof $ === 'function') ? $('constellation-nodes') : null;
    if (!nodesEl || !nodesEl.querySelectorAll) return;
    const stageActive = constellationState.stageFilter !== 'all';
    const hasFilter = Boolean(String(constellationState.search || '').trim()) || stageActive;
    nodesEl.querySelectorAll('.constellation-node[data-node-id]').forEach(card => {
        const node = _constellationFindNode(card.getAttribute('data-node-id'));
        if (!node) return;
        const dimmed = hasFilter && !constellationNodeMatches(node, constellationState.search, constellationState.stageFilter);
        const stageMatch = stageActive && constellationNodeMatches(node, '', constellationState.stageFilter);
        card.classList.toggle('is-dimmed', dimmed);
        card.classList.toggle('is-stage-match', stageMatch);
    });
}

function constellationSetSearch(value) {
    constellationState.search = String(value || '');
    _constellationApplyNodeClasses();
}

function constellationSetStageFilter(filter) {
    const allowed = ['all', 'spark', 'drilling', 'reliable', 'keystones'];
    constellationState.stageFilter = allowed.includes(filter) ? filter : 'all';
    _constellationRenderFilters();
    _constellationApplyNodeClasses();
}


/**
 * Faint concentric orbit rings, rendered as a celestial instrument:
 * a hairline ring, a dashed sub-ring and 30° tick marks (long cardinal ticks
 * labelled N/E/S/W on the outermost orbit). Pure decoration, aria-hidden.
 */
function _constellationRenderOrbits(layout) {
    const svg = (typeof $ === 'function') ? $('constellation-orbits') : null;
    if (!svg) return;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    if (!layout || !layout.rings || !layout.rings.length) return;
    const ownerDocument = svg.ownerDocument || document;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const cx = _constellationRound(CONSTELLATION_PADDING + layout.center.x);
    const cy = _constellationRound(CONSTELLATION_PADDING + layout.center.y);
    const fragment = ownerDocument.createDocumentFragment();
    const rings = layout.rings;
    const outer = rings[rings.length - 1];

    const makeCircle = (radius, className) => {
        const circle = ownerDocument.createElementNS(SVG_NS, 'circle');
        circle.setAttribute('class', className);
        circle.setAttribute('cx', String(cx));
        circle.setAttribute('cy', String(cy));
        circle.setAttribute('r', String(_constellationRound(radius)));
        fragment.appendChild(circle);
    };

    rings.forEach(radius => {
        makeCircle(radius, 'constellation-orbit-ring');
        // Dashed sub-ring just inside each orbit for a precise, engraved look.
        if (radius > 60) makeCircle(radius - 16, 'constellation-orbit-subring');
        for (let degree = 0; degree < 360; degree += 30) {
            const cardinal = degree % 90 === 0;
            const angle = (degree * Math.PI) / 180;
            const reach = cardinal ? 11 : 5;
            const tick = ownerDocument.createElementNS(SVG_NS, 'line');
            tick.setAttribute('class', cardinal ? 'constellation-orbit-tick is-cardinal' : 'constellation-orbit-tick');
            tick.setAttribute('x1', String(_constellationRound(cx + Math.cos(angle) * (radius - reach))));
            tick.setAttribute('y1', String(_constellationRound(cy + Math.sin(angle) * (radius - reach))));
            tick.setAttribute('x2', String(_constellationRound(cx + Math.cos(angle) * (radius + reach))));
            tick.setAttribute('y2', String(_constellationRound(cy + Math.sin(angle) * (radius + reach))));
            fragment.appendChild(tick);
        }
    });

    // Cardinal marks sit just outside the outermost ring: E, S, W, N clockwise.
    [['E', 0], ['S', 90], ['W', 180], ['N', 270]].forEach(([label, degree]) => {
        const angle = (degree * Math.PI) / 180;
        const labelEl = ownerDocument.createElementNS(SVG_NS, 'text');
        labelEl.setAttribute('class', 'constellation-orbit-cardinal');
        labelEl.setAttribute('x', String(_constellationRound(cx + Math.cos(angle) * (outer + 26))));
        labelEl.setAttribute('y', String(_constellationRound(cy + Math.sin(angle) * (outer + 26))));
        labelEl.setAttribute('text-anchor', 'middle');
        labelEl.setAttribute('dominant-baseline', 'middle');
        labelEl.textContent = label;
        fragment.appendChild(labelEl);
    });

    svg.appendChild(fragment);
}

/** Soft nebula glow welded to the stage origin so the centre stays grounded. */
function _constellationRenderNebula(layout) {
    const nebula = (typeof $ === 'function') ? $('constellation-nebula') : null;
    if (!nebula) return;
    if (!layout) {
        nebula.classList.remove('is-visible');
        nebula.style.left = '';
        nebula.style.top = '';
        return;
    }
    nebula.style.left = `${_constellationRound(CONSTELLATION_PADDING + layout.center.x)}px`;
    nebula.style.top = `${_constellationRound(CONSTELLATION_PADDING + layout.center.y)}px`;
    nebula.classList.add('is-visible');
}

/** Bottom-rim action glyphs — identical 15px inline SVGs, tinted in CSS. */
const CONSTELLATION_ACTION_ICONS = Object.freeze({
    add: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M12 5v14"></path><path d="M5 12h14"></path></svg>',
    edit: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4.5 19.5 5.7 15l9.9-9.9a2.1 2.1 0 0 1 3 3L8.7 18l-4.2 1.5Z"></path><path d="m14.1 6.6 3.3 3.3"></path></svg>',
    delete: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 7h16"></path><path d="M9.5 7V4.8h5V7"></path><path d="m6.4 7 1 12.2h9.2L17.6 7"></path><path d="M10.2 10.8v5.4"></path><path d="M13.8 10.8v5.4"></path></svg>'
});

function _constellationActionIcon(kind) {
    return CONSTELLATION_ACTION_ICONS[kind] || '';
}

function _constellationRenderCanvas() {
    const stageEl = $('constellation-stage');
    const nodesEl = $('constellation-nodes');
    const svg = $('constellation-edges');
    const empty = $('constellation-empty');
    if (!stageEl || !nodesEl || !svg) return;

    const readOnly = _constellationReadOnly();
    const domain = _constellationActiveDomain();
    const nodes = _constellationNodesForDomain();
    // A focused node that is no longer on this canvas (delete / domain switch)
    // must drop the frame so panels can never leak across domains.
    if (constellationState.focusModeId
        && !nodes.some(node => node.id === constellationState.focusModeId)) {
        constellationState.focusModeId = null;
        constellationState.selectedNodeId = null;
    }
    const hasContent = Boolean(domain && nodes.length);
    if (empty) empty.classList.toggle('hidden', hasContent);
    const emptyBtn = $('constellation-empty-btn');
    if (emptyBtn) emptyBtn.classList.toggle('hidden', readOnly);

    if (!hasContent) {
        constellationState.layout = null;
        constellationState.renderedDomainId = null;
        constellationState.needsFit = true;
        constellationState.renderedPositions = new Map();
        stageEl.style.width = '100%';
        stageEl.style.height = '100%';
        stageEl.style.transform = '';
        constellationState.appliedTransform = '';
        nodesEl.innerHTML = '';
        while (svg.firstChild) svg.removeChild(svg.firstChild);
        constellationState.edgeSignature = '';
        _constellationCancelReparent();
        _constellationRenderOrbits(null);
        _constellationRenderNebula(null);
        _constellationRenderFocus();
        // Release stale card references from the resize observer.
        _constellationSyncEdgeObserver();
        return;
    }

    const layout = constellationComputeLayout(nodes);
    constellationState.layout = layout;
    const padding = CONSTELLATION_PADDING;
    const width = layout.width + padding * 2;
    const height = layout.height + padding * 2;
    stageEl.style.width = `${Math.round(width)}px`;
    stageEl.style.height = `${Math.round(height)}px`;
    _constellationRenderOrbits(layout);
    _constellationRenderNebula(layout);

    const previousPositions = (constellationState.renderedPositions instanceof Map)
        ? constellationState.renderedPositions
        : new Map();
    const nextPositions = new Map();
    const hasFilter = Boolean(constellationState.search.trim()) || constellationState.stageFilter !== 'all';
    const stageActive = constellationState.stageFilter !== 'all';
    nodesEl.innerHTML = nodes.map(node => {
        const pos = layout.positions.get(node.id);
        if (!pos) return '';
        const stage = constellationNormalizeStage(node.stage);
        const meta = constellationStageMeta(stage);
        const dimmed = hasFilter && !constellationNodeMatches(node, constellationState.search, constellationState.stageFilter);
        const stageMatch = stageActive && constellationNodeMatches(node, '', constellationState.stageFilter);
        const focused = constellationState.focusModeId === node.id;
        const left = _constellationRound(padding + pos.x - layout.cardWidth / 2);
        const top = _constellationRound(padding + pos.y - layout.cardHeight / 2);
        nextPositions.set(node.id, { left, top });
        return `<div class="constellation-node stage-${stage} ${node.pinned ? 'is-pinned' : ''} ${dimmed ? 'is-dimmed' : ''} ${stageMatch ? 'is-stage-match' : ''} ${focused ? 'is-focused' : ''}" data-node-id="${escapeHtml(node.id)}" data-stage="${stage}" data-depth="${pos.depth}" style="left:${left}px;top:${top}px;width:${layout.cardWidth}px;height:${layout.cardHeight}px">
            <button type="button" class="constellation-node-hit" onclick="constellationNodeClick(event, ${_constellationJsArg(node.id)})" aria-label="Open ${escapeHtml(node.title)}">
                <div class="constellation-node-top">
                    <span class="constellation-stage-chip">${meta.name}</span>
                    ${node.pinned ? '<span class="constellation-pin-dot" aria-hidden="true">✦</span>' : ''}
                </div>
                <div class="constellation-node-title">${escapeHtml(node.title)}</div>
                ${node.coreRule ? `<div class="constellation-node-rule">${escapeHtml(node.coreRule)}</div>` : ''}
            </button>
            ${readOnly ? '' : `<div class="constellation-node-actions" role="group" aria-label="Node actions">
                <button type="button" class="constellation-action is-add" onclick="constellationSprout(event, ${_constellationJsArg(node.id)})" aria-label="Add child" title="Add child">${_constellationActionIcon('add')}</button>
                <button type="button" class="constellation-action is-edit" onclick="constellationEditNode(event, ${_constellationJsArg(node.id)})" aria-label="Edit" title="Edit">${_constellationActionIcon('edit')}</button>
                <button type="button" class="constellation-action is-danger" onclick="constellationDeleteNode(event, ${_constellationJsArg(node.id)})" aria-label="Delete" title="Delete">${_constellationActionIcon('delete')}</button>
            </div>`}
        </div>`;
    }).join('');

    // A render can replace the card mid-press; never let a stale hold fire.
    if (constellationState.hold && constellationState.hold.card
        && constellationState.hold.card.isConnected === false) {
        _constellationClearHold();
    }

    // Connectors are derived straight from the layout positions, so this is a
    // pure data → SVG pass: no card measuring, no forced layout.
    redrawConstellationEdges();
    _constellationSyncEdgeObserver();

    // FLIP glide: nodes that changed orbit slide from their previous spot to the
    // new one, so a re-parented branch visibly migrates instead of teleporting.
    if (previousPositions.size && !_constellationPrefersReducedMotion()) {
        const gliders = [];
        nextPositions.forEach((position, id) => {
            const previous = previousPositions.get(id);
            if (!previous) return;
            const dx = previous.left - position.left;
            const dy = previous.top - position.top;
            if (Math.abs(dx) < 0.6 && Math.abs(dy) < 0.6) return;
            const card = _constellationNodeCard(id);
            if (!card) return;
            card.classList.add('is-gliding');
            card.style.transform = `translate(${_constellationRound(dx)}px, ${_constellationRound(dy)}px)`;
            gliders.push(card);
        });
        if (gliders.length) {
            _constellationNextFrame(() => _constellationNextFrame(() => {
                gliders.forEach(card => { card.style.transform = ''; });
                setTimeout(() => gliders.forEach(card => card.classList.remove('is-gliding')), 640);
            }));
        }
    }
    constellationState.renderedPositions = nextPositions;

    // A Firestore echo can rebuild the cards mid-gesture: re-decorate the new
    // DOM so the tether, dimming and drop targets survive the swap.
    if (constellationState.reparent) _constellationRenderReparentLayer();

    // Refresh both flanking panels (and the active ring) after every rebuild.
    _constellationRenderFocus();

    if (constellationState.focusModeId) {
        const focusId = constellationState.focusModeId;
        constellationState.renderedDomainId = domain.id;
        _constellationNextFrame(() => constellationFocusNode(focusId, false));
    } else if (constellationState.focusNodeId) {
        const focusId = constellationState.focusNodeId;
        constellationState.focusNodeId = null;
        constellationState.renderedDomainId = domain.id;
        _constellationNextFrame(() => constellationCenterNode(focusId, true));
    } else if (constellationState.needsFit) {
        // First paint / viewport resize: land instantly, no glide.
        constellationState.renderedDomainId = domain.id;
        _constellationNextFrame(() => constellationCenterCamera(false));
    } else if (constellationState.renderedDomainId !== domain.id) {
        // Domain switch: glide the camera to the new constellation centre.
        constellationState.renderedDomainId = domain.id;
        _constellationNextFrame(() => constellationCenterCamera(true));
    } else {
        _constellationApplyViewportTransform(false);
    }
}



// ----------------------------------------------------------------------------
// PAN / ZOOM / FIT-ALL CANVAS CONTROLS
// ----------------------------------------------------------------------------

function _constellationViewport() {
    return (typeof $ === 'function') ? $('constellation-viewport') : null;
}

/**
 * Cached viewport box in client coordinates. The full-bleed canvas never
 * scrolls, so one read per gesture/resize is enough — pointer handlers must not
 * force layout on every move.
 */
function _constellationViewportRect() {
    if (constellationState.viewportRect) return constellationState.viewportRect;
    const viewport = _constellationViewport();
    if (!viewport || typeof viewport.getBoundingClientRect !== 'function') return null;
    try {
        const rect = viewport.getBoundingClientRect();
        if (!rect || (!rect.width && !rect.height)) return null;
        constellationState.viewportRect = {
            left: rect.left,
            top: rect.top,
            width: rect.width,
            height: rect.height
        };
        return constellationState.viewportRect;
    } catch (e) {
        return null;
    }
}

function _constellationInvalidateViewportRect() {
    constellationState.viewportRect = null;
    if (constellationState.reparent) constellationState.reparent.rootDockRect = null;
}

/** Single transform string — pan + zoom are one GPU-composited matrix. */
function _constellationViewportTransformValue() {
    const { scale, panX, panY } = constellationState.view;
    return `translate3d(${_constellationRound(panX)}px, ${_constellationRound(panY)}px, 0) scale(${scale})`;
}

/**
 * The only place the stage transform is ever written. `will-change: transform`
 * lives on `.constellation-stage` in CSS, so this stays a compositor-only update
 * (no layout, no paint, no SVG work).
 */
function _constellationApplyViewportTransform(animate) {
    const stageEl = $('constellation-stage');
    if (!stageEl) return;
    if (animate) {
        stageEl.classList.add('is-animating');
        if (constellationState.viewAnimTimer) clearTimeout(constellationState.viewAnimTimer);
        constellationState.viewAnimTimer = setTimeout(() => {
            constellationState.viewAnimTimer = null;
            stageEl.classList.remove('is-animating');
        }, 360);
    }
    const transform = _constellationViewportTransformValue();
    if (transform !== constellationState.appliedTransform) {
        constellationState.appliedTransform = transform;
        stageEl.style.transform = transform;
    }
    _constellationSyncZoomControls();
}

/**
 * Single source of truth for the bottom-right HUD: the slider handle, its
 * filled track and the clickable percentage readout always mirror the live
 * camera scale, no matter how the zoom was driven (slider, wheel, pinch, Center).
 */
function _constellationSyncZoomControls() {
    const percent = Math.round(constellationState.view.scale * 100);
    const label = (typeof $ === 'function') ? $('constellation-zoom-label') : null;
    if (label) {
        const text = `${percent}%`;
        if (label.innerText !== text) label.innerText = text;
        label.setAttribute('title', `Reset to 100% · ${text}`);
    }
    const slider = (typeof $ === 'function') ? $('constellation-zoom-slider') : null;
    if (!slider) return;
    const min = _constellationNumber(slider.min, Math.round(CONSTELLATION_ZOOM_MIN * 100));
    const max = _constellationNumber(slider.max, Math.round(CONSTELLATION_ZOOM_MAX * 100));
    const clamped = Math.round(_constellationClamp(percent, min, max));
    if (Number(slider.value) !== clamped) slider.value = String(clamped);
    const ratio = max > min ? (clamped - min) / (max - min) : 0;
    slider.style.setProperty('--constellation-zoom-fill', `${_constellationRound(ratio * 100)}%`);
    slider.setAttribute('aria-valuetext', `${percent}%`);
}

/**
 * Coalesces pointermove / wheel updates into exactly one transform write per
 * animation frame. Camera glides still write immediately so the CSS transition
 * starts on this frame.
 */
function _constellationScheduleViewportTransform(animate) {
    if (animate) {
        _constellationApplyViewportTransform(true);
        return;
    }
    constellationState.pendingViewTransform = true;
    if (constellationState.viewFrame) return;
    const run = () => {
        constellationState.viewFrame = 0;
        if (!constellationState.pendingViewTransform) return;
        constellationState.pendingViewTransform = false;
        _constellationApplyViewportTransform(false);
    };
    if (typeof requestAnimationFrame === 'function') {
        constellationState.viewFrame = requestAnimationFrame(run);
    } else {
        constellationState.viewFrame = setTimeout(run, 16);
    }
}

/**
 * Pure viewport zoom math: scales around a fixed screen point (the slider uses
 * the exact viewport centre) while keeping that point stationary. Pan is
 * adjusted proportionally to the zoom ratio, so nothing drifts toward the
 * top-left corner. Exported for the unit tests.
 */
function constellationScaleAround(view, nextScale, px, py) {
    const current = (view && typeof view === 'object') ? view : { scale: 1, panX: 0, panY: 0 };
    const currentScale = _constellationNumber(current.scale, 1) || 1;
    const clamped = _constellationClamp(_constellationNumber(nextScale, currentScale), CONSTELLATION_ZOOM_MIN, CONSTELLATION_ZOOM_MAX);
    const anchorX = _constellationNumber(px, 0);
    const anchorY = _constellationNumber(py, 0);
    const worldX = (anchorX - _constellationNumber(current.panX, 0)) / currentScale;
    const worldY = (anchorY - _constellationNumber(current.panY, 0)) / currentScale;
    return {
        scale: clamped,
        panX: anchorX - worldX * clamped,
        panY: anchorY - worldY * clamped
    };
}

function _constellationSetScaleAround(nextScale, px, py, animate) {
    const current = constellationState.view;
    const next = constellationScaleAround(current, nextScale, px, py);
    if (Math.abs(next.scale - current.scale) < 0.0005) return;
    constellationState.view = next;
    _constellationScheduleViewportTransform(Boolean(animate));
}

/**
 * Slider drag: zoom around the exact viewport centre (never the top-left
 * corner). Pan is recomputed from the zoom ratio, so the constellation stays
 * centred on screen while the handle travels from 40% to 160%.
 */
function constellationSetZoomPercent(value) {
    const viewport = _constellationViewport();
    if (!viewport || !constellationState.layout) {
        // Nothing to zoom yet — snap the handle back to the live camera.
        _constellationSyncZoomControls();
        return;
    }
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (w < 40 || h < 40) return;
    const percent = _constellationClamp(_constellationNumber(value, 100), CONSTELLATION_ZOOM_MIN * 100, CONSTELLATION_ZOOM_MAX * 100);
    _constellationSetScaleAround(percent / 100, w / 2, h / 2, false);
}

/** Clicking the percentage readout snaps the camera back to 100%. */
function constellationResetZoom() {
    const viewport = _constellationViewport();
    if (!viewport || !constellationState.layout) return;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (w < 40 || h < 40) return;
    _constellationSetScaleAround(1, w / 2, h / 2, true);
}

/**
 * "Center camera": fits the whole domain inside the viewport *and* re-centres
 * the (0, 0) origin, because the layout bounds are symmetric around it. Used on
 * domain switches (animated) and on first paint / resize (instant).
 */
function constellationCenterCamera(animate = true) {
    const viewport = _constellationViewport();
    const layout = constellationState.layout;
    if (!viewport || !layout) return;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (w < 40 || h < 40) {
        constellationState.needsFit = true;
        return;
    }
    constellationState.needsFit = false;
    const contentW = layout.width + CONSTELLATION_PADDING * 2;
    const contentH = layout.height + CONSTELLATION_PADDING * 2;
    const scale = _constellationClamp(Math.min(w / contentW, h / contentH), CONSTELLATION_ZOOM_MIN, CONSTELLATION_ZOOM_MAX);
    constellationState.view = {
        scale,
        panX: (w - contentW * scale) / 2,
        panY: (h - contentH * scale) / 2
    };
    _constellationApplyViewportTransform(Boolean(animate));
}

function constellationFitAll(animate = true) {
    constellationCenterCamera(animate);
}

function constellationCenterNode(nodeId, animate = true) {
    const viewport = _constellationViewport();
    const layout = constellationState.layout;
    const pos = layout && layout.positions.get(nodeId);
    if (!viewport || !pos) return;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (w < 40 || h < 40) return;
    const scale = _constellationClamp(Math.max(constellationState.view.scale, 0.82), CONSTELLATION_ZOOM_MIN, CONSTELLATION_ZOOM_MAX);
    // Layout positions are card centres, so the maths stays drift-free.
    const centerX = CONSTELLATION_PADDING + pos.x;
    const centerY = CONSTELLATION_PADDING + pos.y;
    constellationState.view = {
        scale,
        panX: w / 2 - centerX * scale,
        panY: h / 2 - centerY * scale
    };
    _constellationApplyViewportTransform(Boolean(animate));
}

function constellationJumpToNode(nodeId) {
    openConstellationNode(nodeId);
}

// ----------------------------------------------------------------------------
// FOCUS MODE — smooth camera centring + dual read-only flanking panels
// ----------------------------------------------------------------------------
// A plain click never opens the centre modal any more. It centres the camera
// between two symmetric display panels and renders the node read-only on both
// sides. The centre modal is reserved strictly for Edit Mode.

const CONSTELLATION_FOCUS_SIDE = 16;
const CONSTELLATION_FOCUS_TOP = 76;
const CONSTELLATION_FOCUS_BOTTOM = 24;
const CONSTELLATION_FOCUS_WIDTH_MIN = 320;
const CONSTELLATION_FOCUS_WIDTH_MAX = 430;

/** Mirrors the CSS `clamp(320px, 27vw, 430px)` panel width. */
function _constellationFocusPanelWidth() {
    const viewport = _constellationViewport();
    const width = (viewport && viewport.clientWidth) ? viewport.clientWidth
        : (typeof window !== 'undefined' ? window.innerWidth : 1280);
    return Math.round(_constellationClamp(width * 0.27, CONSTELLATION_FOCUS_WIDTH_MIN, CONSTELLATION_FOCUS_WIDTH_MAX));
}

/** The open rectangle between both panels, in viewport pixels. */
function _constellationFocusFrame() {
    const viewport = _constellationViewport();
    const width = (viewport && viewport.clientWidth) ? viewport.clientWidth
        : (typeof window !== 'undefined' ? window.innerWidth : 1280);
    const height = (viewport && viewport.clientHeight) ? viewport.clientHeight
        : (typeof window !== 'undefined' ? window.innerHeight : 720);
    const panelWidth = _constellationFocusPanelWidth();
    const leftEdge = CONSTELLATION_FOCUS_SIDE + panelWidth;
    const rightEdge = width - CONSTELLATION_FOCUS_SIDE - panelWidth;
    return {
        width,
        height,
        centerX: (leftEdge + rightEdge) / 2,
        centerY: CONSTELLATION_FOCUS_TOP + (height - CONSTELLATION_FOCUS_BOTTOM - CONSTELLATION_FOCUS_TOP) / 2
    };
}

/** Smooth 320ms camera glide that parks one node dead-centre in open space. */
function constellationFocusNode(nodeId, animate = true) {
    const viewport = _constellationViewport();
    const layout = constellationState.layout;
    const pos = layout && layout.positions.get(nodeId);
    if (!viewport || !pos) return;
    const frame = _constellationFocusFrame();
    if (frame.width < 40 || frame.height < 40) return;
    const scale = _constellationClamp(1, CONSTELLATION_ZOOM_MIN, CONSTELLATION_ZOOM_MAX);
    const worldX = CONSTELLATION_PADDING + pos.x;
    const worldY = CONSTELLATION_PADDING + pos.y;
    constellationState.needsFit = false;
    constellationState.view = {
        scale,
        panX: frame.centerX - worldX * scale,
        panY: frame.centerY - worldY * scale
    };
    _constellationApplyViewportTransform(Boolean(animate));
}

function constellationEnterFocus(nodeId, options = {}) {
    const node = _constellationFindNode(nodeId);
    if (!node) return;
    if (constellationState.reparent) _constellationCancelReparent();
    constellationState.focusModeId = node.id;
    constellationState.selectedNodeId = node.id;
    constellationState.editDraft = null;
    _constellationRenderFocus();
    _constellationNextFrame(() => constellationFocusNode(node.id, options.animate !== false));
}

function constellationExitFocus(event) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (event && event.preventDefault) event.preventDefault();
    if (!constellationState.focusModeId && !constellationState.selectedNodeId) return;
    constellationState.focusModeId = null;
    if (!constellationState.editDraft) constellationState.selectedNodeId = null;
    _constellationRenderFocus();
}


function _constellationFocusSection(title, body) {
    if (!body) return '';
    return `<section class="constellation-focus-section">
        <h3 class="constellation-focus-label">${escapeHtml(title)}</h3>
        ${body}
    </section>`;
}

/** `Mistake -> Fix` lines become a scannable arrow list. */
function _constellationTrapsRows(text) {
    const lines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 4);
    if (!lines.length) return '';
    return `<div class="constellation-focus-traps">${lines.map(line => {
        const parts = line.split(/\s*(?:->|→)\s*/);
        if (parts.length >= 2) {
            return `<div class="constellation-trap-row">
                <span class="constellation-trap-mistake">${escapeHtml(parts[0])}</span>
                <span class="constellation-trap-arrow" aria-hidden="true">→</span>
                <span class="constellation-trap-fix">${escapeHtml(parts.slice(1).join(' → '))}</span>
            </div>`;
        }
        return `<div class="constellation-trap-row"><span class="constellation-trap-mistake">${escapeHtml(line)}</span></div>`;
    }).join('')}</div>`;
}

/**
 * Left panel — identity, stage track, mastery meter, lineage and the timeline.
 * The right panel owns the teaching content, so this side answers "what is
 * this, how far along is it, and where does it sit in the map".
 */
function _constellationFocusIdentity(node) {
    const readOnly = _constellationReadOnly();
    const stage = constellationNormalizeStage(node.stage);
    const meta = constellationStageMeta(stage);
    const coreRule = String(node.coreRule || '').trim();
    const summary = constellationFocusSummary(node, constellationState.nodes);
    const domain = _constellationDomainById(node.domainId) || _constellationActiveDomain();
    const milestones = _constellationSortedMilestones(node);

    const stagePips = CONSTELLATION_STAGE_META.map(entry => {
        const classes = ['constellation-focus-pip'];
        if (entry.stage < stage) classes.push('is-lit');
        if (entry.stage === stage) classes.push('is-current');
        return `<span class="${classes.join(' ')}" data-stage="${entry.stage}" title="${escapeHtml(entry.name)}"></span>`;
    }).join('');
    const trackHtml = `<div class="constellation-focus-track" role="img" aria-label="Stage ${stage} of ${CONSTELLATION_STAGE_META.length} — ${escapeHtml(meta.name)}">${stagePips}</div>`;

    const meterHtml = summary.masteryTotal
        ? `<div class="constellation-focus-meter">
            <div class="constellation-focus-meter-head">
                <span>Mastery</span>
                <span class="constellation-focus-meter-value">${summary.masteryDone} / ${summary.masteryTotal}</span>
            </div>
            <div class="constellation-focus-meter-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${summary.masteryPercent}" aria-label="Mastery progress">
                <span class="constellation-focus-meter-fill" style="width:${summary.masteryPercent}%"></span>
            </div>
        </div>`
        : `<div class="constellation-focus-meter">
            <div class="constellation-focus-meter-head"><span>Mastery</span></div>
            <p class="constellation-focus-meter-note">No mastery criteria yet.</p>
        </div>`;

    const statsHtml = `<div class="constellation-focus-stats">
        <div class="constellation-focus-stat">
            <span class="constellation-focus-stat-value">${summary.children}</span>
            <span class="constellation-focus-stat-label">Children</span>
        </div>
        <div class="constellation-focus-stat">
            <span class="constellation-focus-stat-value">${summary.milestones}</span>
            <span class="constellation-focus-stat-label">Milestones</span>
        </div>
        <div class="constellation-focus-stat">
            <span class="constellation-focus-stat-value">${escapeHtml(_constellationShortDate(summary.lastTouched))}</span>
            <span class="constellation-focus-stat-label">Last touch</span>
        </div>
    </div>`;

    const domainRow = domain
        ? `<div class="constellation-focus-context-row" style="--constellation-accent:${_constellationAccentColor(domain.accentColor)}">
            <span class="constellation-focus-domain-dot" aria-hidden="true"></span>
            <span class="constellation-focus-context-value">${escapeHtml(domain.name)}</span>
        </div>`
        : '';
    const lineageRow = `<div class="constellation-focus-context-row">
            <span class="constellation-focus-context-key">${summary.parentId ? 'Under' : 'Root'}</span>
            <span class="constellation-focus-context-value">${escapeHtml(summary.parentTitle || 'Root breakthrough')}</span>
        </div>`;
    const contextHtml = `<div class="constellation-focus-context">${domainRow}${lineageRow}</div>`;

    const timelineHtml = milestones.length
        ? `<div class="constellation-focus-timeline">${milestones.slice(0, 6).map(item => {
            const msStage = constellationNormalizeStage(item.stageReached || stage);
            const note = String(item.note || '').trim() || 'Recorded';
            return `<div class="constellation-focus-timeline-row">
                <span class="constellation-focus-ms-date">${escapeHtml(_constellationShortDate(item.date))}</span>
                <span class="constellation-focus-timeline-stage">${escapeHtml(constellationStageMeta(msStage).name)}</span>
                <span class="constellation-focus-ms-note">${escapeHtml(note)}</span>
            </div>`;
        }).join('')}</div>`
        : '';

    return [
        `<div class="constellation-focus-bar">
            <span class="constellation-stage-pill stage-${stage}">${meta.name}</span>
            ${readOnly ? '' : `<button type="button" class="constellation-icon-btn ${node.pinned ? 'is-pinned' : ''}" onclick="constellationTogglePin()" aria-pressed="${node.pinned}" aria-label="Pin">${node.pinned ? '✦' : '☆'}</button>
            <button type="button" class="constellation-edit-btn" onclick="constellationBeginEdit()">Edit</button>`}
            <button type="button" class="constellation-icon-btn constellation-focus-close" onclick="constellationExitFocus(event)" aria-label="Close">✕</button>
        </div>`,
        `<h2 class="constellation-focus-title">${escapeHtml(node.title)}</h2>`,
        coreRule ? `<div class="constellation-core-callout constellation-focus-rule"><p class="constellation-core-rule">${escapeHtml(coreRule)}</p></div>` : '',
        trackHtml,
        meterHtml,
        statsHtml,
        contextHtml,
        _constellationFocusSection('Timeline', timelineHtml)
    ].join('');
}

/** Right panel — the teaching content: mechanics, mastery, traps and proof. */
function _constellationFocusNotes(node) {
    const readOnly = _constellationReadOnly();
    const mechanics = String(node.mechanics || '').trim();
    const traps = String(node.trapsAndFixes || '').trim();
    const checklist = node.checklist || [];
    const milestones = _constellationSortedMilestones(node);
    const proofs = milestones.filter(item => item.imageDataUrl).slice(0, 4);

    const checklistHtml = checklist.length
        ? `<div class="constellation-checklist constellation-focus-checklist">${checklist.map(item => `<label class="constellation-check ${item.done ? 'is-done' : ''}">
                <input type="checkbox" ${item.done ? 'checked' : ''} ${readOnly ? 'disabled' : ''} onchange="constellationToggleChecklist(${_constellationJsArg(item.id)}, this.checked)">
                <span class="constellation-check-text">${escapeHtml(item.text)}</span>
            </label>`).join('')}</div>`
        : '';
    const proofHtml = proofs.length
        ? `<div class="constellation-focus-thumbs">${proofs.map(item => `<button type="button" class="constellation-focus-thumb" onclick="openConstellationImage(${_constellationJsArg(node.id)}, ${_constellationJsArg(item.id)})" aria-label="Proof">
                <img src="${item.imageDataUrl}" alt="" loading="lazy">
            </button>`).join('')}</div>`
        : '';

    return [
        '<div class="constellation-focus-bar is-end"><span class="constellation-focus-label">Field notes</span><button type="button" class="constellation-icon-btn constellation-focus-close" onclick="constellationExitFocus(event)" aria-label="Close">✕</button></div>',
        _constellationFocusSection('Mechanics', mechanics ? `<p class="constellation-focus-prose">${escapeHtml(mechanics)}</p>` : ''),
        _constellationFocusSection('Mastery', checklistHtml),
        _constellationFocusSection('Traps', _constellationTrapsRows(traps)),
        _constellationFocusSection('Proof', proofHtml)
    ].join('');
}

/** Repaints both panels + the active-node ring straight from state. */
function _constellationRenderFocus() {
    const host = (typeof $ === 'function') ? $('constellation-focus') : null;
    const left = (typeof $ === 'function') ? $('constellation-focus-left') : null;
    const right = (typeof $ === 'function') ? $('constellation-focus-right') : null;
    const viewport = _constellationViewport();
    if (!host || !left || !right) return;
    const node = _constellationFindNode(constellationState.focusModeId);
    const nodesEl = (typeof $ === 'function') ? $('constellation-nodes') : null;
    if (nodesEl && nodesEl.querySelectorAll) {
        nodesEl.querySelectorAll('.constellation-node[data-node-id]').forEach(card => {
            card.classList.toggle('is-focused', Boolean(node) && card.getAttribute('data-node-id') === node.id);
            // A stale hover ring must never outlive the highway that lit it.
            card.classList.remove('is-highway-target');
        });
    }
    if (viewport && viewport.classList) viewport.classList.toggle('has-focus', Boolean(node));
    if (!node) {
        host.classList.remove('is-open');
        host.setAttribute('aria-hidden', 'true');
        left.innerHTML = '';
        right.innerHTML = '';
        // Highway state is a class toggle on the existing SVG, never a rebuild.
        _constellationApplyEdgeFocus();
        return;
    }
    left.innerHTML = _constellationFocusIdentity(node);
    right.innerHTML = _constellationFocusNotes(node);
    host.classList.add('is-open');
    host.setAttribute('aria-hidden', 'false');
    // Highway hit ribbons follow focus — again, classes only.
    _constellationApplyEdgeFocus();
}

/**
 * Unified pan tracking. A press is only *armed* here; the viewport starts
 * panning once the pointer travels CONSTELLATION_PAN_THRESHOLD_PX, so a plain
 * click on a node, connector or empty space still behaves like a click.
 */
function _constellationArmPan(event, fromNode) {
    const viewport = _constellationViewport();
    // Nothing rendered = nothing to pan (and the empty-state CTA stays crisp).
    if (!viewport || !constellationState.layout) return;
    // One rect read per gesture start — never inside pointermove.
    _constellationInvalidateViewportRect();
    constellationState.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        panX: constellationState.view.panX,
        panY: constellationState.view.panY,
        fromNode: Boolean(fromNode),
        active: false
    };
}

function _constellationOnPointerDown(event) {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;
    const target = event.target;
    // Panels, HUD clusters and the 3 node action buttons own the press.
    const blocked = Boolean(target && target.closest
        && target.closest('.constellation-hud, .constellation-hud-cluster, .constellation-focus, .constellation-node-actions'));
    if (blocked) return;
    const onNode = Boolean(target && target.closest && target.closest('.constellation-node'));
    const onHighway = Boolean(target && target.closest && target.closest('.constellation-edge-hit'));
    // Re-Parent Mode owns dragging: a node press or the detach dock is a drop
    // target, anything else cancels.
    if (constellationState.reparent) {
        const onDock = Boolean(target && target.closest && target.closest('#constellation-root-target'));
        if (!onNode && !onDock) _constellationCancelReparent();
        return;
    }
    // Empty canvas exits Focus Mode; nodes and highway lines keep it open.
    if (!onNode && !onHighway && constellationState.focusModeId) constellationExitFocus();
    _constellationArmPan(event, onNode);
}

function _constellationOnPointerMove(event) {
    const drag = constellationState.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.active) {
        if (Math.hypot(dx, dy) < CONSTELLATION_PAN_THRESHOLD_PX) return;
        // A live re-parent tether already owns this gesture.
        if (constellationState.reparent) {
            constellationState.drag = null;
            return;
        }
        drag.active = true;
        // Dragging off a node early cancels the 1s hold and pans instead.
        if (drag.fromNode) _constellationClearHold(true);
        const viewport = _constellationViewport();
        if (viewport) {
            viewport.classList.add('is-panning');
            try { viewport.setPointerCapture(event.pointerId); } catch (e) {}
        }
    }
    constellationState.view = {
        scale: constellationState.view.scale,
        panX: drag.panX + dx,
        panY: drag.panY + dy
    };
    // One GPU transform write per animation frame — no DOM, no layout, no SVG.
    _constellationScheduleViewportTransform(false);
}

function _constellationEndPointer(event) {
    const drag = constellationState.drag;
    const viewport = _constellationViewport();
    if (viewport) {
        viewport.classList.remove('is-panning');
        try { if (event && event.pointerId !== undefined) viewport.releasePointerCapture(event.pointerId); } catch (e) {}
    }
    // A real pan must never be mistaken for a highway or node click.
    if (drag && drag.active) {
        constellationState.suppressEdgeClickUntil = Date.now() + 350;
        if (drag.fromNode) constellationState.suppressNodeClickUntil = Date.now() + 350;
    }
    constellationState.drag = null;
}

function _constellationOnWheel(event) {
    if (!constellationState.layout) return;
    // Panels, the edit modal and the HUD own their own scrolling and inputs.
    const target = event && event.target;
    if (target && typeof target.closest === 'function'
        && target.closest('.constellation-focus-panel, .constellation-drawer, .constellation-hud, .constellation-hud-cluster')) return;
    const rect = _constellationViewportRect();
    if (!rect) return;
    event.preventDefault();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const unit = event.deltaMode === 1 ? 16 : (event.deltaMode === 2 ? rect.height : 1);
    const delta = event.deltaY * unit;
    // Trackpad pinch arrives as a ctrl-modified wheel with small deltas, so it
    // gets a stronger factor and still lands on the same single transform path.
    const intensity = event.ctrlKey ? 0.01 : 0.0015;
    const nextScale = constellationState.view.scale * Math.exp(-delta * intensity);
    _constellationSetScaleAround(nextScale, px, py, false);
}

/** Safari trackpad pinch: GestureEvent.scale is relative to the gesture start. */
function _constellationOnGestureStart(event) {
    if (!constellationState.layout) return;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    constellationState.pinch = { scale: constellationState.view.scale };
}

function _constellationOnGestureChange(event) {
    const origin = constellationState.pinch;
    if (!constellationState.layout || !origin) return;
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    const rect = _constellationViewportRect();
    if (!rect) return;
    const factor = _constellationNumber(event && event.scale, 1);
    _constellationSetScaleAround(origin.scale * factor, rect.width / 2, rect.height / 2, false);
}

function _constellationOnGestureEnd(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    constellationState.pinch = null;
}

// ----------------------------------------------------------------------------
// HOLD-TO-RE-PARENT — 1s press, live SVG tether, magnetic drop targets
// ----------------------------------------------------------------------------

/** Normal node click; a hold gesture suppresses the click that follows it. */
function constellationNodeClick(event, nodeId) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (Date.now() < (constellationState.suppressNodeClickUntil || 0)) {
        if (event && event.preventDefault) event.preventDefault();
        return;
    }
    openConstellationNode(nodeId);
}

/** Rendered card lookup by id (no CSS selector interpolation). */
function _constellationNodeCard(nodeId) {
    const nodesEl = (typeof $ === 'function') ? $('constellation-nodes') : null;
    if (!nodesEl || !nodesEl.querySelectorAll || !nodeId) return null;
    const cards = nodesEl.querySelectorAll('.constellation-node[data-node-id]');
    for (let index = 0; index < cards.length; index += 1) {
        if (cards[index].getAttribute('data-node-id') === String(nodeId)) return cards[index];
    }
    return null;
}

/** Hover preview: ring the highway's destination node. */
function _constellationHoverHighway(targetNodeId, active) {
    const card = _constellationNodeCard(targetNodeId);
    if (!card || !card.classList) return;
    card.classList.toggle('is-highway-target', Boolean(active));
}

/** Glides Focus Mode to a connected node without ever closing the panels. */
function _constellationGlideFocus(nodeId) {
    const node = _constellationFindNode(nodeId);
    if (!node) return;
    if (node.domainId && node.domainId !== constellationState.activeDomainId) return;
    constellationState.focusModeId = node.id;
    constellationState.selectedNodeId = node.id;
    _constellationRenderFocus();
    constellationFocusNode(node.id, true);
}

/** Highway click: a <6px gesture glides the camera, a drag already panned. */
function _constellationOnHighwayClick(event) {
    if (!constellationState.focusModeId) return;
    if (Date.now() < (constellationState.suppressEdgeClickUntil || 0)) return;
    const target = event.target;
    if (!target || !target.closest) return;
    const hit = target.closest('.constellation-edge-hit');
    if (!hit) return;
    const targetId = hit.getAttribute('data-target-node-id');
    if (!targetId) return;
    if (event.preventDefault) event.preventDefault();
    if (event.stopPropagation) event.stopPropagation();
    _constellationGlideFocus(targetId);
}

/**
 * Card centre in stage space (unscaled, including the layout padding), read
 * straight from the radial layout — never from the DOM. Falls back to the
 * reparent centre cache so a drag never triggers a layout read.
 */
function _constellationNodeCenter(nodeId) {
    const reparent = constellationState.reparent;
    if (reparent && reparent.centers && reparent.centers.has(nodeId)) return reparent.centers.get(nodeId);
    const layout = constellationState.layout;
    const pos = layout && layout.positions ? layout.positions.get(nodeId) : null;
    if (!pos) return null;
    return {
        x: _constellationRound(CONSTELLATION_PADDING + pos.x),
        y: _constellationRound(CONSTELLATION_PADDING + pos.y)
    };
}

/** Client coordinates → stage coordinates (undoes pan + zoom). */
function _constellationStagePoint(clientX, clientY) {
    const rect = _constellationViewportRect();
    if (!rect) return null;
    const view = constellationState.view;
    return {
        x: (clientX - rect.left - view.panX) / view.scale,
        y: (clientY - rect.top - view.panY) / view.scale
    };
}

function _constellationRemoveHoldRing(card) {
    if (!card) return;
    const ring = card.querySelector('.constellation-hold-ring');
    if (ring && ring.parentNode) ring.parentNode.removeChild(ring);
}

function _constellationClearHold(suppressClick) {
    const hold = constellationState.hold;
    if (!hold) return;
    constellationState.hold = null;
    clearTimeout(hold.graceTimer);
    clearTimeout(hold.timer);
    if (hold.card) {
        hold.card.classList.remove('is-holding');
        _constellationRemoveHoldRing(hold.card);
    }
    if (suppressClick) constellationState.suppressNodeClickUntil = Date.now() + 350;
}

function _constellationBeginHold(nodeId, event) {
    if (!_constellationCanEdit(false)) return;
    if (!nodeId || !event) return;
    // The press is the user gesture: unlock Web Audio before the 1s tick.
    if (typeof unlockAudioContext === 'function') {
        try { unlockAudioContext(); } catch (e) {}
    }
    const card = _constellationNodeCard(nodeId);
    if (!card) return;
    _constellationClearHold();
    const hold = {
        pointerId: event.pointerId,
        sourceId: nodeId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        card,
        graceTimer: null,
        timer: null,
        activated: false
    };
    hold.graceTimer = setTimeout(() => _constellationShowHoldRing(hold), CONSTELLATION_HOLD_GRACE_MS);
    hold.timer = setTimeout(() => _constellationActivateReparent(hold, hold.lastX, hold.lastY), CONSTELLATION_HOLD_TOTAL_MS);
    constellationState.hold = hold;
}

/** 140ms grace: only now does the radial progress ring appear and fill. */
function _constellationShowHoldRing(hold) {
    if (constellationState.hold !== hold || hold.activated) return;
    const card = hold.card;
    if (!card || card.isConnected === false) return;
    const ownerDocument = card.ownerDocument || (typeof document !== 'undefined' ? document : null);
    if (!ownerDocument) return;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const svg = ownerDocument.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'constellation-hold-ring');
    svg.setAttribute('viewBox', '0 0 160 160');
    svg.setAttribute('aria-hidden', 'true');
    ['track', 'progress'].forEach(kind => {
        const circle = ownerDocument.createElementNS(SVG_NS, 'circle');
        circle.setAttribute('class', `constellation-hold-${kind}`);
        circle.setAttribute('cx', '80');
        circle.setAttribute('cy', '80');
        circle.setAttribute('r', String(CONSTELLATION_HOLD_RING_RADIUS));
        svg.appendChild(circle);
    });
    card.appendChild(svg);
    svg.style.setProperty('--hold-duration', `${CONSTELLATION_HOLD_FILL_MS}ms`);
    card.classList.add('is-holding');
    // Flush the empty ring first, then start the CSS stroke-dashoffset fill
    // (860ms linear) so it completes exactly at the 1s hold mark.
    void svg.getBoundingClientRect();
    svg.classList.add('is-counting');
}

function _constellationActivateReparent(hold, clientX, clientY) {
    if (constellationState.hold !== hold || hold.activated) return;
    hold.activated = true;
    clearTimeout(hold.graceTimer);
    clearTimeout(hold.timer);
    constellationState.hold = null;
    // The hold won the gesture: any armed pan must never fire afterwards.
    if (constellationState.drag) {
        constellationState.drag = null;
        const viewport = _constellationViewport();
        if (viewport) viewport.classList.remove('is-panning');
    }

    const source = _constellationFindNode(hold.sourceId);
    if (!source) {
        if (hold.card) hold.card.classList.remove('is-holding');
        _constellationRemoveHoldRing(hold.card);
        return;
    }
    const domainNodes = _constellationNodesForDomain(source.domainId);
    // Fresh gesture: the cached viewport box and dock rect are re-measured once.
    _constellationInvalidateViewportRect();
    constellationState.reparent = {
        sourceId: source.id,
        domainId: source.domainId,
        invalidIds: constellationGetDescendantIds(source.id, domainNodes),
        pointerId: hold.pointerId,
        pointerDown: true,
        pointerClient: { x: clientX, y: clientY },
        startX: hold.startX,
        startY: hold.startY,
        activatedAt: Date.now(),
        moved: false,
        hoverId: null,
        rootHover: false,
        rootDockRect: null,
        centers: new Map(),
        pointer: null
    };
    constellationState.suppressNodeClickUntil = Date.now() + 700;
    _constellationRenderReparentLayer();
    _constellationUpdateReparentPointer(clientX, clientY);
    _constellationPlayHoldTick();
}

function _constellationApplyReparentClasses() {
    const reparent = constellationState.reparent;
    const nodesEl = (typeof $ === 'function') ? $('constellation-nodes') : null;
    if (!reparent || !nodesEl || !nodesEl.querySelectorAll) return;
    nodesEl.querySelectorAll('.constellation-node[data-node-id]').forEach(card => {
        const id = card.getAttribute('data-node-id');
        const invalid = reparent.invalidIds.has(id);
        card.classList.toggle('is-invalid-target', invalid);
        card.classList.toggle('is-reparent-target', !invalid);
        card.classList.toggle('is-target-hover', !invalid && reparent.hoverId === id);
        card.classList.toggle('is-reparent-source', id === reparent.sourceId);
    });
}

function _constellationTetherElement() {
    const existing = (typeof $ === 'function') ? $('constellation-tether') : null;
    if (existing) return existing;
    const stageEl = (typeof $ === 'function') ? $('constellation-stage') : null;
    const ownerDocument = stageEl && (stageEl.ownerDocument || document);
    if (!stageEl || !ownerDocument) return null;
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const svg = ownerDocument.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('id', 'constellation-tether');
    svg.setAttribute('class', 'constellation-tether');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    const glow = ownerDocument.createElementNS(SVG_NS, 'line');
    glow.setAttribute('class', 'constellation-tether-glow');
    const line = ownerDocument.createElementNS(SVG_NS, 'line');
    line.setAttribute('class', 'constellation-tether-line');
    const hand = ownerDocument.createElementNS(SVG_NS, 'circle');
    hand.setAttribute('class', 'constellation-tether-hand');
    hand.setAttribute('r', '5');
    svg.appendChild(glow);
    svg.appendChild(line);
    svg.appendChild(hand);
    stageEl.appendChild(svg);
    return svg;
}

function _constellationRenderTether(from, to) {
    if (!from || !to) return;
    const svg = _constellationTetherElement();
    if (!svg) return;
    const glow = svg.querySelector('.constellation-tether-glow');
    const line = svg.querySelector('.constellation-tether-line');
    const hand = svg.querySelector('.constellation-tether-hand');
    [glow, line].forEach(el => {
        if (!el) return;
        el.setAttribute('x1', String(_constellationRound(from.x)));
        el.setAttribute('y1', String(_constellationRound(from.y)));
        el.setAttribute('x2', String(_constellationRound(to.x)));
        el.setAttribute('y2', String(_constellationRound(to.y)));
    });
    if (hand) {
        hand.setAttribute('cx', String(_constellationRound(to.x)));
        hand.setAttribute('cy', String(_constellationRound(to.y)));
    }
    svg.classList.add('is-live');
}

function _constellationHideTether() {
    const svg = (typeof $ === 'function') ? $('constellation-tether') : null;
    if (svg) svg.classList.remove('is-live');
}

/**
 * Nearest drop destination for a stage-space point.
 *
 * Node circles are ALWAYS tested first, so the lone T1 root that lives at the
 * stage origin (0, 0) can never be hijacked by a detachment target. The
 * "Detach to Root" dock only arms when zero node circles are in snap radius.
 */
function _constellationTargetAt(point, client) {
    const reparent = constellationState.reparent;
    if (!reparent || !point) return { nodeId: null, root: false };
    const nearest = constellationResolveDropTarget(point, reparent.centers, reparent.invalidIds);
    if (nearest.nodeId) return { nodeId: nearest.nodeId, root: false };
    const source = _constellationFindNode(reparent.sourceId);
    if (source && source.parentId && _constellationRootDockHit(client)) {
        return { nodeId: null, root: true };
    }
    return { nodeId: null, root: false };
}

/** Cached client-space box of the floating detach dock (measured once). */
function _constellationMeasureRootDock(el, reparent) {
    const target = el || ((typeof $ === 'function') ? $('constellation-root-target') : null);
    if (!target || typeof target.getBoundingClientRect !== 'function') return null;
    try {
        const rect = target.getBoundingClientRect();
        if (!rect || (!rect.width && !rect.height)) return null;
        const snapshot = { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
        if (reparent) reparent.rootDockRect = snapshot;
        return snapshot;
    } catch (e) {
        return null;
    }
}

function _constellationRootDockHit(client) {
    const reparent = constellationState.reparent;
    if (!reparent || !client) return false;
    const el = (typeof $ === 'function') ? $('constellation-root-target') : null;
    if (!el || !el.classList || !el.classList.contains('is-visible')) return false;
    const rect = reparent.rootDockRect || _constellationMeasureRootDock(el, reparent);
    if (!rect) return false;
    const pad = 10;
    return client.x >= rect.left - pad && client.x <= rect.right + pad
        && client.y >= rect.top - pad && client.y <= rect.bottom + pad;
}

/** Stage-space centre of the detach dock, used as the tether's end point. */
function _constellationRootDockCenter() {
    const reparent = constellationState.reparent;
    if (!reparent) return null;
    const rect = reparent.rootDockRect
        || _constellationMeasureRootDock(null, reparent);
    if (!rect) return null;
    return _constellationStagePoint((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
}

function _constellationUpdateReparentPointer(clientX, clientY) {
    const reparent = constellationState.reparent;
    if (!reparent) return;
    reparent.pointerClient = { x: clientX, y: clientY };
    const point = _constellationStagePoint(clientX, clientY);
    if (!point) return;
    reparent.pointer = point;
    const target = _constellationTargetAt(point, reparent.pointerClient);
    // Only touch the DOM when the magnetic hover actually changes — a pointer
    // move that stays on the same target is a tether update and nothing else.
    const hoverChanged = reparent.hoverId !== target.nodeId || reparent.rootHover !== target.root;
    reparent.hoverId = target.nodeId;
    reparent.rootHover = target.root;
    if (hoverChanged) {
        _constellationApplyReparentClasses();
        const rootEl = (typeof $ === 'function') ? $('constellation-root-target') : null;
        if (rootEl) rootEl.classList.toggle('is-hover', target.root);
    }

    const sourceCenter = _constellationNodeCenter(reparent.sourceId);
    if (!sourceCenter) return;
    let end = point;
    if (target.nodeId) {
        end = reparent.centers.get(target.nodeId) || point;
    } else if (target.root) {
        end = _constellationRootDockCenter() || point;
    }
    _constellationRenderTether(sourceCenter, end);
}

/** Decorates the freshly rendered canvas and arms the detach dock. */
function _constellationRenderReparentLayer() {
    const reparent = constellationState.reparent;
    if (!reparent) return;
    const source = _constellationFindNode(reparent.sourceId);
    if (!source || source.domainId !== constellationState.activeDomainId || _constellationReadOnly()) {
        _constellationCancelReparent();
        return;
    }
    const viewport = _constellationViewport();
    if (viewport) viewport.classList.add('is-reparenting');

    // Centres come straight from the radial layout — no DOM measuring, so a
    // magnetic snap never forces a reflow.
    const layout = constellationState.layout;
    const centers = new Map();
    if (layout && layout.positions) {
        _constellationNodesForDomain(reparent.domainId).forEach(node => {
            const pos = node && layout.positions.get(node.id);
            if (!pos) return;
            centers.set(node.id, {
                x: _constellationRound(CONSTELLATION_PADDING + pos.x),
                y: _constellationRound(CONSTELLATION_PADDING + pos.y)
            });
        });
    }
    reparent.centers = centers;
    _constellationApplyReparentClasses();

    const rootEl = (typeof $ === 'function') ? $('constellation-root-target') : null;
    if (rootEl) {
        // Only a branch that already has a parent can be detached to root.
        const canDetach = Boolean(layout && source.parentId);
        reparent.rootDockRect = null;
        rootEl.classList.remove('is-hover');
        rootEl.classList.toggle('is-visible', canDetach);
        // The dock is positioned by CSS, so stale inline coordinates must go.
        rootEl.style.left = '';
        rootEl.style.top = '';
        if (canDetach) _constellationMeasureRootDock(rootEl, reparent);
    }
    _constellationTetherElement();
    if (reparent.pointerClient) {
        _constellationUpdateReparentPointer(reparent.pointerClient.x, reparent.pointerClient.y);
    }
}

function _constellationCancelReparent() {
    const reparent = constellationState.reparent;
    if (!reparent) return;
    constellationState.reparent = null;
    constellationState.suppressNodeClickUntil = Date.now() + 450;
    const nodesEl = (typeof $ === 'function') ? $('constellation-nodes') : null;
    if (nodesEl && nodesEl.querySelectorAll) {
        nodesEl.querySelectorAll('.constellation-node').forEach(card => {
            card.classList.remove('is-invalid-target', 'is-reparent-target', 'is-target-hover', 'is-reparent-source', 'is-holding');
            _constellationRemoveHoldRing(card);
        });
    }
    const viewport = _constellationViewport();
    if (viewport) viewport.classList.remove('is-reparenting');
    const rootEl = (typeof $ === 'function') ? $('constellation-root-target') : null;
    if (rootEl) rootEl.classList.remove('is-visible', 'is-hover');
    _constellationHideTether();
}

/**
 * Commits the drop: the source takes the *target node itself* as its parent —
 * one `parentId` write, then the whole subtree re-orbits. It never inherits the
 * target's own parent, so a T3+ branch dropped on a T1 root always lands one
 * tier below that exact root.
 */
async function _constellationCommitReparent(targetId) {
    const reparent = constellationState.reparent;
    if (!reparent) return;
    const dropParentId = (typeof targetId === 'string' && targetId.trim()) ? targetId.trim() : null;
    const plan = constellationPlanReparent(constellationState.nodes, reparent.sourceId, dropParentId);
    _constellationCancelReparent();
    if (!plan.valid) return;
    if (!plan.changed) {
        if (constellationState.editDraft && constellationState.selectedNodeId === plan.sourceId) {
            constellationState.editDraft.parentId = plan.parentId;
        }
        return;
    }
    const node = _constellationFindNode(plan.sourceId);
    if (!node) return;
    // plan.parentId === targetNode.id (or null for a detach) — never targetNode.parentId.
    node.parentId = plan.parentId;
    node.updatedAt = new Date().toISOString();
    if (constellationState.editDraft && constellationState.selectedNodeId === node.id) {
        constellationState.editDraft.parentId = plan.parentId;
    }
    _constellationPersistLocalCache();
    _constellationRenderCanvas();
    if (constellationState.selectedNodeId) _constellationRenderDrawer();
    _constellationNextFrame(() => _constellationFlashBranch(node.id));
    _constellationPlayTetherChime();
    await _constellationPersistNode(node, { immediate: true });
}

function _constellationOnNodePointerDown(event) {
    if (typeof event.button === 'number' && event.button !== 0 && event.pointerType === 'mouse') return;
    const target = event.target;
    if (!target || !target.closest) return;
    const card = target.closest('.constellation-node');
    if (!card) return;
    // Bottom-rim quick actions never arm the hold gesture.
    if (target.closest('.constellation-node-actions')) return;
    const reparent = constellationState.reparent;
    if (reparent) {
        // Armed click-to-target mode: let the capture-phase click decide.
        constellationState.suppressNodeClickUntil = Date.now() + 450;
        return;
    }
    _constellationBeginHold(card.getAttribute('data-node-id'), event);
}

function _constellationOnHoldPointerMove(event) {
    const hold = constellationState.hold;
    if (hold) {
        if (hold.pointerId !== event.pointerId) return;
        hold.lastX = event.clientX;
        hold.lastY = event.clientY;
        // Drifting away before the 1s mark is a normal drag, not a hold.
        if (Math.hypot(event.clientX - hold.startX, event.clientY - hold.startY) > CONSTELLATION_HOLD_DRIFT_PX) {
            _constellationClearHold(true);
        }
        return;
    }
    const reparent = constellationState.reparent;
    if (!reparent) return;
    if (reparent.pointerDown && event.pointerId !== reparent.pointerId) return;
    if (!reparent.pointerDown && event.pointerType !== 'mouse') return;
    if (!reparent.moved
        && Math.hypot(event.clientX - reparent.startX, event.clientY - reparent.startY) > 5) {
        reparent.moved = true;
    }
    _constellationUpdateReparentPointer(event.clientX, event.clientY);
}

function _constellationOnHoldPointerUp(event) {
    if (event && event.type === 'pointercancel') {
        _constellationClearHold(true);
        _constellationCancelReparent();
        return;
    }
    const hold = constellationState.hold;
    if (hold && hold.pointerId === event.pointerId) {
        // Released before 1s → a normal click opens Focus Mode.
        _constellationClearHold();
        return;
    }
    const reparent = constellationState.reparent;
    if (!reparent || !reparent.pointerDown || reparent.pointerId !== event.pointerId) return;
    const point = _constellationStagePoint(event.clientX, event.clientY);
    const target = _constellationTargetAt(point, { x: event.clientX, y: event.clientY });
    if (target.nodeId || target.root) {
        _constellationCommitReparent(target.root ? null : target.nodeId);
        return;
    }
    reparent.pointerDown = false;
    const elapsed = Date.now() - reparent.activatedAt;
    if (reparent.moved || elapsed > 420) {
        _constellationCancelReparent();
        return;
    }
    // Short release without a target keeps the mode armed for a click.
    _constellationUpdateReparentPointer(event.clientX, event.clientY);
}

function _constellationOnReparentClick(event) {
    const reparent = constellationState.reparent;
    if (!reparent) return false;
    if (event.target && event.target.closest
        && event.target.closest('.constellation-hud, .constellation-hud-cluster, .constellation-node-actions')) return false;
    if (event.preventDefault) event.preventDefault();
    if (event.stopPropagation) event.stopPropagation();
    constellationState.suppressNodeClickUntil = Date.now() + 500;
    const point = _constellationStagePoint(event.clientX, event.clientY);
    const target = _constellationTargetAt(point, { x: event.clientX, y: event.clientY });
    if (target.nodeId || target.root) _constellationCommitReparent(target.root ? null : target.nodeId);
    else _constellationCancelReparent();
    return true;
}

function _constellationOnContextMenu(event) {
    if (!constellationState.hold && !constellationState.reparent) return;
    if (event && event.preventDefault) event.preventDefault();
}

/** Soft Web Audio tick when the ring completes and Re-Parent Mode locks. */
function _constellationPlayHoldTick() {
    if (typeof audioMuted !== 'undefined' && audioMuted) return;
    if (typeof getAudioContext !== 'function') return;
    try {
        const ctx = getAudioContext();
        const now = ctx.currentTime + 0.01;
        const oscillator = ctx.createOscillator();
        const gain = ctx.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(880, now);
        oscillator.frequency.exponentialRampToValueAtTime(1318.51, now + 0.08);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.07, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
        oscillator.connect(gain);
        gain.connect(ctx.destination);
        oscillator.start(now);
        oscillator.stop(now + 0.2);
    } catch (e) {}
}

/** Soft two-note chime when a branch lands on its new orbit. */
function _constellationPlayTetherChime() {
    if (typeof audioMuted !== 'undefined' && audioMuted) return;
    if (typeof getAudioContext !== 'function') return;
    try {
        const ctx = getAudioContext();
        const now = ctx.currentTime + 0.02;
        [659.25, 987.77].forEach((frequency, index) => {
            const oscillator = ctx.createOscillator();
            const gain = ctx.createGain();
            oscillator.type = 'sine';
            oscillator.frequency.setValueAtTime(frequency, now + index * 0.07);
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.setValueAtTime(0.0001, now + index * 0.07);
            gain.gain.linearRampToValueAtTime(0.08, now + index * 0.07 + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + index * 0.07 + 0.7);
            oscillator.connect(gain);
            gain.connect(ctx.destination);
            oscillator.start(now + index * 0.07);
            oscillator.stop(now + index * 0.07 + 0.8);
        });
    } catch (e) {}
}

// ----------------------------------------------------------------------------
// STATIC EVENT BINDING (once per session)
// ----------------------------------------------------------------------------

function _constellationBindStatic() {
    if (constellationState.bound) return;
    constellationState.bound = true;

    const viewport = _constellationViewport();
    if (viewport && viewport.addEventListener) {
        // Capture phase: the hold timer starts before pan/click handlers run.
        viewport.addEventListener('pointerdown', _constellationOnNodePointerDown, true);
        viewport.addEventListener('click', _constellationOnReparentClick, true);
        viewport.addEventListener('click', _constellationOnHighwayClick);
        viewport.addEventListener('contextmenu', _constellationOnContextMenu);
        viewport.addEventListener('pointerdown', _constellationOnPointerDown);
        viewport.addEventListener('pointermove', _constellationOnPointerMove);
        viewport.addEventListener('pointerup', _constellationEndPointer);
        viewport.addEventListener('pointercancel', _constellationEndPointer);
        viewport.addEventListener('wheel', _constellationOnWheel, { passive: false });
        // Safari trackpad pinch only fires GestureEvents (Chrome reports a
        // ctrl-modified wheel, already handled above).
        if ('ongesturestart' in viewport) {
            viewport.addEventListener('gesturestart', _constellationOnGestureStart, { passive: false });
            viewport.addEventListener('gesturechange', _constellationOnGestureChange, { passive: false });
            viewport.addEventListener('gestureend', _constellationOnGestureEnd, { passive: false });
        }
    }

    // Releases can land outside the viewport once a hold has begun.
    if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('pointermove', _constellationOnHoldPointerMove, { passive: true });
        document.addEventListener('pointerup', _constellationOnHoldPointerUp);
        document.addEventListener('pointercancel', _constellationOnHoldPointerUp);
    }
    if (typeof window !== 'undefined' && window.addEventListener) {
        window.addEventListener('blur', () => {
            _constellationClearHold(true);
            _constellationCancelReparent();
        });
        // Esc on the canvas itself leaves Constellation (layered: any open
        // modal / drawer / tether drag consumes the key first).
        window.addEventListener('keydown', _constellationOnWindowKeyDown);
    }

    // Paste must work while merely *viewing* a node, so listen on the document
    // and let the handler decide whether a Constellation node is open.
    if (typeof document !== 'undefined' && document.addEventListener
        && constellationState.pasteBound !== true) {
        constellationState.pasteBound = true;
        document.addEventListener('paste', _constellationHandlePaste);
    }

    // Edges must survive late webfont swaps and any stage box change.
    _constellationSyncEdgeObserver();
    if (typeof document !== 'undefined' && document.fonts && document.fonts.ready
        && typeof document.fonts.ready.then === 'function') {
        document.fonts.ready
            .then(() => _constellationNextFrame(redrawConstellationEdges))
            .catch(() => {});
    }

    if (typeof document !== 'undefined' && document.addEventListener) {
        document.addEventListener('click', _constellationOnDocumentClick);
        document.addEventListener('keydown', _constellationOnKeyDown);
    }
}

function _constellationOnDocumentClick(event) {
    const menu = (typeof $ === 'function') ? $('constellation-domain-menu') : null;
    if (!menu || menu.classList.contains('hidden')) return;
    if (event.target && event.target.closest && (event.target.closest('#constellation-domain-menu') || event.target.closest('.constellation-domain-menu-btn'))) return;
    menu.classList.add('hidden');
}

/** An Escape consumed by a Constellation layer must never reach the exit path. */
function _constellationConsumeEscape(event) {
    if (!event) return;
    if (typeof event.preventDefault === 'function') event.preventDefault();
    if (typeof event.stopPropagation === 'function') event.stopPropagation();
}

/** True while the full-bleed Constellation canvas owns the screen. */
function _constellationViewOpen() {
    if (typeof document === 'undefined') return false;
    const view = (typeof $ === 'function') ? $('view-constellation') : null;
    return Boolean(view && view.classList && !view.classList.contains('hidden'));
}

/**
 * Esc typed into a text field belongs to that field, never to the canvas: node
 * field-note inputs, the HUD filter and any contenteditable host keep their own
 * Escape so typing is never interrupted.
 */
function _constellationEscapeFromTextField(event) {
    if (typeof document === 'undefined') return false;
    const active = document.activeElement;
    const target = (event && event.target) || null;
    const nodes = [];
    if (active && active !== document.body) nodes.push(active);
    if (target && target !== document.body && target !== active) nodes.push(target);
    return nodes.some(node => {
        if (!node || !node.tagName) return false;
        const tag = String(node.tagName).toLowerCase();
        if (tag === 'textarea') return true;
        if (tag === 'input') {
            const type = String(node.type || 'text').toLowerCase();
            return ['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image'].indexOf(type) === -1;
        }
        if (node.isContentEditable === true) return true;
        return typeof node.closest === 'function' && Boolean(node.closest('[contenteditable]'));
    });
}

/**
 * Closes the innermost open Constellation layer, in stacking order:
 * tether / re-parent drag → dialogs → node editor modal → field-note drawer →
 * open node. Returns true when a layer consumed the Escape.
 */
function _constellationDismissTopLayer() {
    if (constellationState.reparent || constellationState.hold) {
        _constellationClearHold(true);
        _constellationCancelReparent();
        return true;
    }
    const imageModal = (typeof $ === 'function') ? $('constellation-image-modal') : null;
    if (imageModal && !imageModal.classList.contains('hidden')) {
        closeConstellationImage();
        return true;
    }
    if (_constellationCloseConfirmWithoutChoice()) return true;
    if (constellationState.promptResolver) {
        constellationCancelPrompt();
        return true;
    }
    if (constellationState.editDraft) {
        constellationCancelEdit();
        return true;
    }
    if (constellationState.focusModeId) {
        constellationExitFocus();
        return true;
    }
    if (constellationState.selectedNodeId) {
        closeConstellationDrawer();
        return true;
    }
    return false;
}

function _constellationOnKeyDown(event) {
    if (!event) return;
    // Escape always cancels a pending hold or an armed re-parent gesture.
    if (event.key === 'Escape' && (constellationState.reparent || constellationState.hold)) {
        _constellationConsumeEscape(event);
        _constellationClearHold(true);
        _constellationCancelReparent();
        return;
    }
    // Ctrl/⌘ + Enter saves the open draft without leaving the modal.
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && constellationState.editDraft) {
        event.preventDefault();
        constellationSaveEdit();
        return;
    }
    if (event.key !== 'Escape') return;
    const imageModal = (typeof $ === 'function') ? $('constellation-image-modal') : null;
    if (imageModal && !imageModal.classList.contains('hidden')) {
        _constellationConsumeEscape(event);
        closeConstellationImage();
        return;
    }
    if (_constellationCloseConfirmWithoutChoice()) {
        _constellationConsumeEscape(event);
        return;
    }
    if (constellationState.promptResolver) {
        _constellationConsumeEscape(event);
        constellationCancelPrompt();
        return;
    }
    // Escape discards the draft first, then dismisses Focus Mode panels.
    if (constellationState.editDraft) {
        _constellationConsumeEscape(event);
        constellationCancelEdit();
        return;
    }
    if (constellationState.focusModeId) {
        _constellationConsumeEscape(event);
        constellationExitFocus();
        return;
    }
    if (constellationState.selectedNodeId) {
        _constellationConsumeEscape(event);
        closeConstellationDrawer();
    }
}

/**
 * Esc on the bare canvas exits Constellation and returns to the tab that opened
 * it. Every Escape that belongs to a modal, draft, field-note drawer or tether
 * drag is consumed earlier by `_constellationOnKeyDown` (stopPropagation), so
 * this window listener only fires for an Escape meant to leave the map.
 */
function _constellationOnWindowKeyDown(event) {
    if (!event || event.key !== 'Escape') return;
    if (event.defaultPrevented) return;
    if (!_constellationViewOpen()) return;
    // Defence in depth: if the document handler never saw this key (unbound,
    // or the event originated on window) still close the top layer first.
    if (_constellationDismissTopLayer()) {
        _constellationConsumeEscape(event);
        return;
    }
    // Never tear the map down while the operator is typing in a field.
    if (_constellationEscapeFromTextField(event)) return;
    _constellationConsumeEscape(event);
    constellationExit();
}


// ----------------------------------------------------------------------------
// FIELD GUIDE MODAL — read-first editorial view + dedicated edit mode
// ----------------------------------------------------------------------------
// Read Mode is strictly display: no inputs, no textareas, no placeholder copy.
// Edit Mode is explicit (the `Edit` button), drafts every field locally, and
// only writes to Firestore/local storage when `Save` (or Ctrl+Enter) is pressed.

const CONSTELLATION_EDIT_LIMITS = Object.freeze({
    title: 90,
    coreRule: 280,
    mechanics: 4000,
    trapsAndFixes: 4000
});

function _constellationSelectedNode() {
    return _constellationFindNode(constellationState.selectedNodeId);
}

/** Local, discardable copy of every editable field (incl. the parent link). */
function _constellationStartDraft(node) {
    return {
        title: node.title,
        coreRule: node.coreRule || '',
        mechanics: node.mechanics || '',
        trapsAndFixes: node.trapsAndFixes || '',
        parentId: node.parentId || null,
        stage: constellationNormalizeStage(node.stage),
        pinned: Boolean(node.pinned),
        checklist: (node.checklist || []).map(item => ({
            id: item.id,
            text: item.text,
            done: Boolean(item.done)
        }))
    };
}

function openConstellationNode(nodeId, options = {}) {
    const node = _constellationFindNode(nodeId);
    if (!node) return;
    if (constellationState.reparent) _constellationCancelReparent();
    const wantsEdit = Boolean(options && options.edit) && _constellationCanEdit(false);
    if (node.domainId && node.domainId !== constellationState.activeDomainId) {
        constellationState.activeDomainId = node.domainId;
        constellationState.renderedDomainId = null;
        constellationState.needsFit = false;
        _constellationRememberActiveDomain();
        renderConstellationView({ skipDrawer: true });
    }
    constellationState.selectedNodeId = node.id;
    if (wantsEdit) {
        // The centred modal exists for Edit Mode only.
        constellationState.editDraft = _constellationStartDraft(node);
        _constellationRenderDrawer();
        _constellationShowDrawer();
        _constellationNextFrame(() => {
            const input = document.querySelector('.constellation-drawer-body .constellation-input.is-title');
            if (!input) return;
            try { input.focus(); input.select(); } catch (e) {}
        });
        return;
    }
    constellationEnterFocus(node.id);
}

function _constellationShowDrawer() {
    const drawer = (typeof $ === 'function') ? $('constellation-drawer') : null;
    const backdrop = (typeof $ === 'function') ? $('constellation-drawer-backdrop') : null;
    if (drawer) {
        drawer.classList.add('is-open');
        drawer.setAttribute('aria-hidden', 'false');
    }
    if (backdrop) backdrop.classList.add('is-open');
}

function _constellationHideDrawer() {
    const drawer = (typeof $ === 'function') ? $('constellation-drawer') : null;
    const backdrop = (typeof $ === 'function') ? $('constellation-drawer-backdrop') : null;
    if (drawer) {
        drawer.classList.remove('is-open');
        drawer.setAttribute('aria-hidden', 'true');
    }
    if (backdrop) backdrop.classList.remove('is-open');
}

function closeConstellationDrawer(event) {
    if (event && event.stopPropagation) event.stopPropagation();
    _constellationFlushSaves();
    if (constellationState.editDraft) {
        constellationCancelEdit();
        return;
    }
    constellationExitFocus();
}

// --- Edit mode -------------------------------------------------------------

function constellationBeginEdit() {
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    constellationState.editDraft = _constellationStartDraft(node);
    _constellationRenderDrawer();
    _constellationShowDrawer();
    _constellationNextFrame(() => {
        const input = document.querySelector('.constellation-drawer-body .constellation-input.is-title');
        if (!input) return;
        try { input.focus(); input.select(); } catch (e) {}
    });
}

function constellationCancelEdit() {
    constellationState.editDraft = null;
    _constellationHideDrawer();
    const node = _constellationSelectedNode();
    if (node) constellationEnterFocus(node.id);
    else _constellationRenderFocus();
}

async function constellationSaveEdit(event) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    const draft = constellationState.editDraft;
    if (!node || !draft) return;
    const previousParentId = node.parentId || null;
    const previousStage = constellationNormalizeStage(node.stage);
    node.title = String(draft.title || '').replace(/\s+/g, ' ').trim().slice(0, CONSTELLATION_EDIT_LIMITS.title) || 'Untitled Breakthrough';
    node.coreRule = String(draft.coreRule || '').trim().slice(0, CONSTELLATION_EDIT_LIMITS.coreRule);
    node.mechanics = String(draft.mechanics || '').slice(0, CONSTELLATION_EDIT_LIMITS.mechanics);
    node.trapsAndFixes = String(draft.trapsAndFixes || '').slice(0, CONSTELLATION_EDIT_LIMITS.trapsAndFixes);
    node.checklist = (draft.checklist || [])
        .map(item => ({ id: item.id, text: String(item.text || '').trim().slice(0, 240), done: Boolean(item.done) }))
        .filter(item => item.text.length > 0);
    // Re-parenting is only ever written when the target is a real node in this
    // domain and is not the node itself or one of its descendants.
    const requestedParentId = draft.parentId ? String(draft.parentId) : null;
    const blocked = constellationGetDescendantIds(node.id, constellationState.nodes);
    const requestedParent = requestedParentId ? _constellationFindNode(requestedParentId) : null;
    const validParent = requestedParent
        && !blocked.has(requestedParent.id)
        && requestedParent.domainId === node.domainId;
    node.parentId = validParent ? requestedParent.id : null;
    // Stage + pin are drafted and land in the same single write.
    const nextStage = constellationNormalizeStage(draft.stage);
    const stageMoved = nextStage !== previousStage;
    node.stage = nextStage;
    if (draft.pinned && !node.pinned) {
        const pinnedElsewhere = _constellationNodesForDomain(node.domainId).filter(item => item.pinned && item.id !== node.id);
        node.pinned = pinnedElsewhere.length < CONSTELLATION_MAX_PINNED;
        if (!node.pinned && typeof showToast === 'function') {
            showToast({ title: '✦ Max 2 pinned', subtitle: '', icon: '✦', tier: 'silver', duration: 2200 });
        }
    } else {
        node.pinned = Boolean(draft.pinned);
    }
    node.updatedAt = new Date().toISOString();
    if (stageMoved) {
        const nextMeta = constellationStageMeta(nextStage);
        node.milestones = node.milestones || [];
        node.milestones.unshift({
            id: _constellationGenerateId('ms'),
            date: node.updatedAt,
            note: nextStage > previousStage ? `Promoted to ${nextMeta.name}` : `Stepped back to ${nextMeta.name}`,
            stageReached: nextStage,
            imageDataUrl: null
        });
    }
    const moved = (node.parentId || null) !== previousParentId;
    constellationState.editDraft = null;
    constellationState.focusModeId = node.id;
    constellationState.selectedNodeId = node.id;
    _constellationHideDrawer();
    _constellationPersistLocalCache();
    _constellationRenderCanvas();
    _constellationNextFrame(() => {
        constellationFocusNode(node.id, true);
        if (moved) _constellationFlashBranch(node.id);
    });
    if (stageMoved) {
        _constellationNextFrame(() => _constellationFlashNode(node.id));
        if (nextStage > previousStage) {
            playConstellationChime(nextStage);
            const messages = {
                2: { title: '🔥 Drilling', subtitle: 'Reps compounding' },
                3: { title: '✨ Reliable', subtitle: 'On demand' },
                4: { title: '✦ Keystone', subtitle: 'Second nature' }
            };
            const message = messages[nextStage];
            if (message && typeof showToast === 'function') {
                showToast({
                    title: message.title,
                    subtitle: message.subtitle,
                    icon: nextStage === 4 ? '👑' : (nextStage === 3 ? '✨' : '🔥'),
                    tier: nextStage === 4 ? 'aureum' : (nextStage === 3 ? 'gold' : 'silver'),
                    duration: 3200
                });
            }
        }
    }
    if (typeof playTone === 'function') playTone('save');
    await _constellationPersistNode(node, { immediate: true });
}

/** Draft-only parent change — nothing is written until Save. */
function constellationDraftParent(parentId) {
    const draft = constellationState.editDraft;
    if (!draft) return;
    draft.parentId = parentId ? String(parentId) : null;
}

/** Draft-only stage pick — the segmented selector repaints in place. */
function constellationDraftStage(value) {
    const draft = constellationState.editDraft;
    if (!draft) return;
    const stage = constellationNormalizeStage(value);
    draft.stage = stage;
    document.querySelectorAll('.constellation-drawer-body .constellation-stage-choice').forEach(button => {
        const isActive = Number(button.dataset.stage) === stage;
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
}

/** Draft-only pin toggle — writes nothing until Save. */
function constellationDraftPin() {
    const draft = constellationState.editDraft;
    if (!draft) return;
    draft.pinned = !draft.pinned;
    const button = document.querySelector('.constellation-drawer-body .constellation-edit-pin');
    if (!button) return;
    button.classList.toggle('is-pinned', draft.pinned);
    button.setAttribute('aria-pressed', draft.pinned ? 'true' : 'false');
    button.innerText = draft.pinned ? '✦' : '☆';
}

/** Gentle ripple through a relocated node and every node below it. */
function _constellationFlashBranch(nodeId) {
    const ids = [nodeId, ...constellationCollectDescendantIds(constellationState.nodes, nodeId)];
    ids.forEach((id, index) => {
        setTimeout(() => _constellationFlashNode(id), index * 60);
    });
}

function constellationDraftField(field, value) {
    const draft = constellationState.editDraft;
    if (!draft || !Object.prototype.hasOwnProperty.call(CONSTELLATION_EDIT_LIMITS, field)) return;
    draft[field] = String(value == null ? '' : value).slice(0, CONSTELLATION_EDIT_LIMITS[field]);
}

function constellationDraftChecklist(itemId, done) {
    const draft = constellationState.editDraft;
    if (!draft) return;
    const item = (draft.checklist || []).find(entry => entry.id === itemId);
    if (item) item.done = Boolean(done);
}

function constellationDraftChecklistText(itemId, text) {
    const draft = constellationState.editDraft;
    if (!draft) return;
    const item = (draft.checklist || []).find(entry => entry.id === itemId);
    if (item) item.text = String(text || '').slice(0, 240);
}

function constellationDraftAddChecklist() {
    const draft = constellationState.editDraft;
    const input = (typeof $ === 'function') ? $('constellation-checklist-input') : null;
    if (!draft || !input) return;
    const text = String(input.value || '').trim();
    if (!text) return;
    draft.checklist = draft.checklist || [];
    draft.checklist.push({ id: _constellationGenerateId('chk'), text: text.slice(0, 240), done: false });
    _constellationRenderDrawer();
    setTimeout(() => {
        const next = $('constellation-checklist-input');
        if (next) next.focus();
    }, 30);
}

function constellationDraftRemoveChecklist(itemId) {
    const draft = constellationState.editDraft;
    if (!draft) return;
    draft.checklist = (draft.checklist || []).filter(item => item.id !== itemId);
    _constellationRenderDrawer();
}

function _constellationTime(value) {
    const iso = _constellationToIso(value);
    const time = iso ? new Date(iso).getTime() : 0;
    return Number.isFinite(time) ? time : 0;
}

function _constellationSortedMilestones(node) {
    return [...(node.milestones || [])].sort((a, b) => _constellationTime(b.date) - _constellationTime(a.date));
}


// --- Edit modal header ----------------------------------------------------

function _constellationEditHead(node) {
    const created = _constellationTime(node.createdAt);
    const updated = _constellationTime(node.updatedAt);
    const creating = Boolean(created && created === updated);
    return `<div class="constellation-edit-head">
        <h2 class="constellation-edit-heading">${creating ? 'New' : 'Edit'}</h2>
        <button type="button" class="constellation-icon-btn" onclick="constellationCancelEdit()" aria-label="Cancel">✕</button>
    </div>`;
}

// --- Edit Mode body (flat, zero nested screens) ---------------------------

function _constellationEditChecklist() {
    const draft = constellationState.editDraft;
    const checklist = draft.checklist || [];
    const rows = checklist.map(item => `<div class="constellation-check is-editable">
        <label class="constellation-check-label">
            <input type="checkbox" ${item.done ? 'checked' : ''} onchange="constellationDraftChecklist(${_constellationJsArg(item.id)}, this.checked)">
            <input type="text" maxlength="240" class="constellation-check-input" value="${escapeHtml(item.text)}" oninput="constellationDraftChecklistText(${_constellationJsArg(item.id)}, this.value)">
        </label>
        <button type="button" class="constellation-check-remove" onclick="constellationDraftRemoveChecklist(${_constellationJsArg(item.id)})" aria-label="Remove">×</button>
    </div>`).join('');
    return `<div class="constellation-field">
        <span class="constellation-field-label">Mastery</span>
        <div class="constellation-checklist">${rows}</div>
        <div class="constellation-add-criterion">
            <input id="constellation-checklist-input" type="text" maxlength="240" class="constellation-criterion-input" placeholder="Add item" onkeydown="if(event.key==='Enter'){event.preventDefault();constellationDraftAddChecklist();}">
            <button type="button" class="constellation-add-btn" onclick="constellationDraftAddChecklist()" aria-label="Add">+</button>
        </div>
    </div>`;
}

/** Proof strip — Ctrl+V paste target + inline thumbnails with `×`. */
function _constellationEditProofs(node) {
    const proofs = (node.milestones || []).filter(item => item.imageDataUrl);
    const thumbs = proofs.map(item => `<span class="constellation-proof-thumb">
        <img src="${item.imageDataUrl}" alt="">
        <button type="button" class="constellation-proof-remove" onclick="constellationRemoveMilestone(${_constellationJsArg(item.id)}, event)" aria-label="Remove">×</button>
    </span>`).join('');
    return `<div class="constellation-field">
        <span class="constellation-field-label">Proof</span>
        <div class="constellation-paste-zone" tabindex="0" aria-label="Paste proof">Paste</div>
        ${thumbs ? `<div class="constellation-proof-strip">${thumbs}</div>` : ''}
    </div>`;
}

function _constellationEditBody(node) {
    const draft = constellationState.editDraft;
    if (!draft) return '';
    const stage = constellationNormalizeStage(draft.stage);
    const stageChoices = CONSTELLATION_STAGE_META.map(meta => `<button type="button" class="constellation-stage-choice ${meta.stage === stage ? 'is-active' : ''}" data-stage="${meta.stage}" aria-pressed="${meta.stage === stage}" onclick="constellationDraftStage(${meta.stage})">${meta.name}</button>`).join('');
    return `<div class="constellation-edit-flat">
        <div class="constellation-edit-top">
            <label class="constellation-field constellation-edit-title">
                <span class="constellation-field-label">Title</span>
                <input type="text" maxlength="90" class="constellation-input is-title" value="${escapeHtml(draft.title)}" oninput="constellationDraftField('title', this.value)">
            </label>
            <div class="constellation-field">
                <span class="constellation-field-label">Stage</span>
                <div class="constellation-stage-select" role="group" aria-label="Stage">${stageChoices}</div>
            </div>
            <div class="constellation-field">
                <span class="constellation-field-label">Pin</span>
                <button type="button" class="constellation-icon-btn constellation-edit-pin ${draft.pinned ? 'is-pinned' : ''}" onclick="constellationDraftPin()" aria-pressed="${draft.pinned}" aria-label="Pin">${draft.pinned ? '✦' : '☆'}</button>
            </div>
        </div>
        <label class="constellation-field">
            <span class="constellation-field-label">Parent</span>
            <select class="constellation-select" onchange="constellationDraftParent(this.value)" aria-label="Parent">
                ${_constellationParentSelectOptions(constellationState.nodes, node.id, draft.parentId || '')}
            </select>
        </label>
        <label class="constellation-field">
            <span class="constellation-field-label">Core Rule</span>
            <textarea rows="2" maxlength="280" class="constellation-textarea-input" oninput="constellationDraftField('coreRule', this.value)">${escapeHtml(draft.coreRule)}</textarea>
        </label>
        <div class="constellation-edit-split">
            <label class="constellation-field">
                <span class="constellation-field-label">Mechanics</span>
                <textarea rows="4" maxlength="4000" class="constellation-textarea-input" oninput="constellationDraftField('mechanics', this.value)">${escapeHtml(draft.mechanics)}</textarea>
            </label>
            <label class="constellation-field">
                <span class="constellation-field-label">Traps &amp; Fixes</span>
                <textarea rows="4" maxlength="4000" class="constellation-textarea-input" placeholder="Mistake → Fix" oninput="constellationDraftField('trapsAndFixes', this.value)">${escapeHtml(draft.trapsAndFixes)}</textarea>
            </label>
        </div>
        ${_constellationEditChecklist()}
        ${_constellationEditProofs(node)}
        <div class="constellation-modal-footer">
            <button type="button" class="constellation-ghost-btn" onclick="constellationCancelEdit()">Cancel</button>
            <button type="button" class="constellation-save-btn" onclick="constellationSaveEdit()">Save</button>
        </div>
    </div>`;
}

function _constellationRenderDrawer() {
    const body = (typeof $ === 'function') ? $('constellation-drawer-body') : null;
    if (!body) return;
    const node = _constellationSelectedNode();
    const draft = constellationState.editDraft;
    // The centred modal renders Edit Mode only — never a read-only view.
    if (!node || !draft || _constellationReadOnly()) {
        body.innerHTML = '';
        if (constellationState.editDraft) constellationState.editDraft = null;
        _constellationHideDrawer();
        return;
    }
    body.innerHTML = _constellationEditHead(node) + _constellationEditBody(node);
}


// --- In-view actions (mastery checklist + proof removal) -------------------

function constellationToggleChecklist(itemId, done) {
    if (!_constellationCanEdit(false)) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    const item = (node.checklist || []).find(entry => entry.id === itemId);
    if (!item) return;
    item.done = Boolean(done);
    node.updatedAt = new Date().toISOString();
    _constellationQueueNodeSave(node.id);
    // Only the flanking panels change — the canvas, layout and SVG stay put.
    _constellationRenderFocus();
    if (typeof playTone === 'function') playTone(item.done ? 'save' : 'delete');
    if (item.done && node.checklist.every(entry => entry.done) && typeof showToast === 'function') {
        showToast({ title: '✓ Checklist complete', subtitle: '', icon: '✓', tier: 'emerald', duration: 2200 });
    }
}

function constellationRemoveMilestone(milestoneId, event) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    node.milestones = (node.milestones || []).filter(item => item.id !== milestoneId);
    node.updatedAt = new Date().toISOString();
    // Proof thumbnails live in the panels/drawer only — no canvas rebuild.
    _constellationRenderFocus();
    if (constellationState.editDraft) _constellationRenderDrawer();
    _constellationPersistNode(node, { immediate: true });
    if (typeof playTone === 'function') playTone('delete');
}



// ----------------------------------------------------------------------------
// STAGE PROMOTION — milestone, canvas evolution, Web Audio chime
// ----------------------------------------------------------------------------

function _constellationFlashNode(nodeId) {
    const card = document.querySelector(`.constellation-node[data-node-id="${String(nodeId).replace(/"/g, '\\"')}"]`);
    if (!card) return;
    // Never fight the FLIP glide for the same transform — pulse once it lands.
    if (card.classList.contains('is-gliding')) {
        setTimeout(() => _constellationFlashNode(nodeId), 700);
        return;
    }
    card.classList.add('is-promoted');
    setTimeout(() => card.classList.remove('is-promoted'), 1500);
}

/**
 * Warm, ascending harmonic chime. Reuses the shared Aureum AudioContext so no
 * extra audio graph or unlock listeners are created.
 */
function playConstellationChime(stage) {
    if (typeof audioMuted !== 'undefined' && audioMuted) return;
    if (typeof getAudioContext !== 'function') return;
    try {
        const ctx = getAudioContext();
        const now = ctx.currentTime + 0.03;
        const safeStage = constellationNormalizeStage(stage);
        const root = safeStage >= 4 ? 196.00 : (safeStage === 3 ? 174.61 : 164.81);
        const ratios = safeStage >= 4
            ? [1, 1.25, 1.5, 2, 2.5, 3, 4]
            : (safeStage === 3 ? [1, 1.25, 1.5, 2, 2.5] : [1, 1.25, 1.5, 2]);

        const master = ctx.createGain();
        master.gain.setValueAtTime(0.0001, now);
        master.gain.linearRampToValueAtTime(0.16, now + 0.08);
        master.gain.exponentialRampToValueAtTime(0.0001, now + 4.2);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(2600, now);
        master.connect(filter);
        filter.connect(ctx.destination);

        ratios.forEach((ratio, index) => {
            const oscillator = ctx.createOscillator();
            const gain = ctx.createGain();
            oscillator.type = index % 2 ? 'triangle' : 'sine';
            oscillator.frequency.setValueAtTime(root * ratio, now);
            if (oscillator.detune) oscillator.detune.setValueAtTime((index - 1) * 2, now);
            const start = now + index * 0.085;
            gain.gain.setValueAtTime(0.0001, now);
            gain.gain.setValueAtTime(0.0001, start);
            gain.gain.linearRampToValueAtTime(0.32 / (1 + index * 0.35), start + 0.03);
            gain.gain.exponentialRampToValueAtTime(0.0001, start + 2.6);
            oscillator.connect(gain);
            gain.connect(master);
            oscillator.start(start);
            oscillator.stop(start + 2.8);
        });
    } catch (e) {}
}


// ----------------------------------------------------------------------------
// CLIPBOARD PROOF IMAGES — compress below 180KB before Firestore
// ----------------------------------------------------------------------------

function _constellationTotalImageBytes(node) {
    return (node?.milestones || []).reduce((total, milestone) => total + (milestone.imageDataUrl ? constellationDataUrlBytes(milestone.imageDataUrl) : 0), 0);
}

async function _constellationDecodeImage(file) {
    if (typeof createImageBitmap === 'function') {
        try {
            const bitmap = await createImageBitmap(file);
            return {
                source: bitmap,
                width: bitmap.width,
                height: bitmap.height,
                cleanup: () => { try { bitmap.close(); } catch (e) {} }
            };
        } catch (e) {}
    }
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const image = new Image();
        image.onload = () => resolve({
            source: image,
            width: image.naturalWidth || image.width,
            height: image.naturalHeight || image.height,
            cleanup: () => { try { URL.revokeObjectURL(url); } catch (e) {} }
        });
        image.onerror = () => {
            try { URL.revokeObjectURL(url); } catch (e) {}
            reject(new Error('image-decode-failed'));
        };
        image.src = url;
    });
}

/**
 * Resizes to a 900px max edge and tries WebP/JPEG at 0.78 quality. Progressively
 * shrinks the canvas if the encoded payload still exceeds the 180KB guard.
 */
async function _constellationCompressImage(file) {
    if (!file || typeof document === 'undefined') return null;
    const decoded = await _constellationDecodeImage(file);
    try {
        const sourceW = decoded.width;
        const sourceH = decoded.height;
        if (!sourceW || !sourceH) return null;
        const baseScale = Math.min(1, CONSTELLATION_IMAGE_MAX_DIMENSION / Math.max(sourceW, sourceH));
        const dimensionSteps = [1, 0.82, 0.68];
        const formats = ['image/webp', 'image/jpeg'];
        let best = null;
        for (const step of dimensionSteps) {
            const width = Math.max(1, Math.round(sourceW * baseScale * step));
            const height = Math.max(1, Math.round(sourceH * baseScale * step));
            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const context = canvas.getContext('2d');
            if (!context) return best;
            context.imageSmoothingEnabled = true;
            context.imageSmoothingQuality = 'high';
            context.drawImage(decoded.source, 0, 0, width, height);
            for (const format of formats) {
                if (format === 'image/jpeg') {
                    // JPEG has no alpha — paint an opaque matte behind the pixels.
                    context.save();
                    context.globalCompositeOperation = 'destination-over';
                    context.fillStyle = '#0b0f16';
                    context.fillRect(0, 0, width, height);
                    context.restore();
                }
                const dataUrl = canvas.toDataURL(format, CONSTELLATION_IMAGE_QUALITY);
                if (!dataUrl || !dataUrl.startsWith(`data:${format}`)) continue;
                const bytes = constellationDataUrlBytes(dataUrl);
                if (!best || bytes < best.bytes) {
                    best = { dataUrl, bytes, width, height, format, withinBounds: bytes <= CONSTELLATION_IMAGE_MAX_BYTES };
                }
                if (bytes <= CONSTELLATION_IMAGE_MAX_BYTES) {
                    return { ...best, withinBounds: true };
                }
            }
        }
        return best;
    } finally {
        decoded.cleanup();
    }
}

function _constellationHandlePaste(event) {
    if (!constellationState.selectedNodeId) return;
    const clipboard = event.clipboardData;
    if (!clipboard || !clipboard.items) return;
    let file = null;
    for (let index = 0; index < clipboard.items.length; index += 1) {
        const item = clipboard.items[index];
        if (item && item.kind === 'file' && String(item.type || '').startsWith('image/')) {
            file = item.getAsFile();
            if (file) break;
        }
    }
    if (!file) return;
    event.preventDefault();
    if (!_constellationCanEdit()) return;
    _constellationAddProofImage(file);
}


async function _constellationAddProofImage(file) {
    const node = _constellationSelectedNode();
    if (!node) return;
    let result = null;
    try {
        result = await _constellationCompressImage(file);
    } catch (e) {
        result = null;
    }
    if (!result) {
        if (typeof showToast === 'function') {
            showToast({
                title: '📎 Unreadable image',
                subtitle: 'PNG or JPG',
                icon: '📎',
                tier: 'silver',
                duration: 2600
            });
        }
        return;
    }
    if (!result.withinBounds) {
        if (typeof showToast === 'function') {
            showToast({
                title: '📎 Too heavy',
                subtitle: `${Math.max(1, Math.round(result.bytes / 1024))}KB · limit 180KB`,
                icon: '📎',
                tier: 'silver',
                duration: 3200
            });
        }
        return;
    }
    const used = _constellationTotalImageBytes(node);
    if (used + result.bytes > CONSTELLATION_IMAGE_BUDGET_BYTES) {
        if (typeof showToast === 'function') {
            showToast({
                title: '📎 Storage full',
                subtitle: 'Remove an older proof first',
                icon: '📎',
                tier: 'silver',
                duration: 3200
            });
        }
        return;
    }
    node.milestones = node.milestones || [];
    node.milestones.unshift({
        id: _constellationGenerateId('ms'),
        date: new Date().toISOString(),
        note: `Screenshot proof · ${Math.max(1, Math.round(result.bytes / 1024))}KB`,
        stageReached: constellationNormalizeStage(node.stage),
        imageDataUrl: result.dataUrl
    });
    node.updatedAt = new Date().toISOString();
    _constellationRenderDrawer();
    _constellationRenderCanvas();
    await _constellationPersistNode(node, { immediate: true });
    if (typeof playTone === 'function') playTone('save');
    if (typeof showToast === 'function') {
        showToast({
            title: '📎 Proof attached',
            subtitle: `${Math.max(1, Math.round(result.bytes / 1024))}KB`,
            icon: '📎',
            tier: 'gold',
            duration: 2200
        });
    }
}

// ----------------------------------------------------------------------------
// INITIALIZATION & NODE TEST EXPORTS
// ----------------------------------------------------------------------------

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('hashchange', _constellationHandleHashChange);
    window.addEventListener('resize', _constellationHandleResize, { passive: true });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        CONSTELLATION_STAGE_META,
        CONSTELLATION_ACCENTS,
        CONSTELLATION_MAX_PINNED,
        CONSTELLATION_IMAGE_MAX_BYTES,
        CONSTELLATION_CARD_WIDTH,
        CONSTELLATION_CARD_HEIGHT,
        CONSTELLATION_HOLD_GRACE_MS,
        CONSTELLATION_HOLD_TOTAL_MS,
        CONSTELLATION_HOLD_FILL_MS,
        CONSTELLATION_TARGET_RADIUS,
        CONSTELLATION_ROOT_TARGET_RADIUS,
        CONSTELLATION_DEFAULT_TAB,
        CONSTELLATION_SVG_NS,
        constellationNormalizeTabId,
        constellationResolveDropTarget,
        constellationScaleAround,
        CONSTELLATION_ZOOM_MIN,
        CONSTELLATION_ZOOM_MAX,
        constellationNormalizeStage,
        constellationStageMeta,
        constellationNormalizeAccent,
        constellationNormalizeDomain,
        constellationNormalizeNode,
        constellationComputeStats,
        constellationFocusSummary,
        CONSTELLATION_CORE_RADIUS,
        CONSTELLATION_RING_BASE,
        CONSTELLATION_RING_GAP,
        constellationComputeLayout,
        constellationEdgeLine,
        constellationBuildEdges,
        constellationHighwayTarget,
        constellationCollectDescendantIds,
        constellationGetDescendantIds,
        constellationParentCandidates,
        constellationPulseSpecs,
        constellationPlanReparent,
        constellationPlanNodeDelete,
        constellationPlanDomainDelete,
        constellationPlanUpdates,
        constellationNodeMatches,
        constellationFormatDate,
        constellationDataUrlBytes,
        // Esc navigation seam (deep-link / layered dismissal unit tests).
        constellationState,
        _constellationOnKeyDown,
        _constellationOnWindowKeyDown,
        _constellationDismissTopLayer,
        _constellationEscapeFromTextField
    };
}

