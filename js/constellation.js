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
const CONSTELLATION_CARD_WIDTH = 220;
const CONSTELLATION_CARD_HEIGHT = 136;
const CONSTELLATION_H_GAP = 38;
const CONSTELLATION_V_GAP = 96;
const CONSTELLATION_PADDING = 110;
const CONSTELLATION_ZOOM_MIN = 0.5;
const CONSTELLATION_ZOOM_MAX = 1.5;
const CONSTELLATION_IMAGE_MAX_DIMENSION = 900;
const CONSTELLATION_IMAGE_QUALITY = 0.78;
const CONSTELLATION_IMAGE_MAX_BYTES = 180 * 1024;
const CONSTELLATION_IMAGE_BUDGET_BYTES = 760 * 1024;
const CONSTELLATION_LOCAL_PREFIX = 'aureum_constellation_v1';
const CONSTELLATION_SETTING_KEY = 'aureum_enable_constellation_v1';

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

/** Deterministic 2-letter monogram derived from the breakthrough title. */
function constellationMonogram(title) {
    const words = String(title || '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return '✦';
    if (words.length === 1) {
        const single = words[0].replace(/[^0-9a-zA-Z\u00C0-\u024F]/g, '');
        return (single.slice(0, 2).toUpperCase() || '✦');
    }
    const letters = words.slice(0, 2).map(word => word.charAt(0)).join('');
    return letters.toUpperCase() || '✦';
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
 * Balanced auto-tiered tree layout. Roots sit on tier 1, children branch below
 * their parent, and each subtree is measured before placement so sibling cards
 * never overlap. Cycles and orphaned parentIds degrade gracefully to roots.
 */
function constellationComputeLayout(nodes, options = {}) {
    const cardWidth = _constellationNumber(options.cardWidth, CONSTELLATION_CARD_WIDTH);
    const cardHeight = _constellationNumber(options.cardHeight, CONSTELLATION_CARD_HEIGHT);
    const hGap = _constellationNumber(options.hGap, CONSTELLATION_H_GAP);
    const vGap = _constellationNumber(options.vGap, CONSTELLATION_V_GAP);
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
    const widths = new Map();
    const measure = (id, stack) => {
        if (widths.has(id)) return widths.get(id);
        if (stack.has(id)) return cardWidth;
        stack.add(id);
        const kids = childIds.get(id) || [];
        let width = cardWidth;
        if (kids.length) {
            let total = 0;
            kids.forEach((kid, index) => { total += measure(kid, stack) + (index ? hGap : 0); });
            width = Math.max(cardWidth, total);
        }
        stack.delete(id);
        widths.set(id, width);
        return width;
    };
    rootIds.forEach(id => measure(id, new Set()));

    const positions = new Map();
    const placed = new Set();
    const place = (id, left, tier, stack) => {
        if (placed.has(id) || stack.has(id)) return;
        placed.add(id);
        stack.add(id);
        const width = widths.get(id) || cardWidth;
        positions.set(id, { x: left + (width - cardWidth) / 2, y: tier * (cardHeight + vGap), tier });
        const kids = childIds.get(id) || [];
        if (kids.length) {
            let total = 0;
            kids.forEach((kid, index) => { total += measure(kid, new Set()) + (index ? hGap : 0); });
            let cursor = left + (width - total) / 2;
            kids.forEach(kid => {
                const kidWidth = measure(kid, new Set());
                place(kid, cursor, tier + 1, stack);
                cursor += kidWidth + hGap;
            });
        }
        stack.delete(id);
    };

    let cursor = 0;
    rootIds.forEach(id => {
        place(id, cursor, 0, new Set());
        cursor += (widths.get(id) || cardWidth) + hGap;
    });

    let minX = 0;
    let minY = 0;
    let maxX = 0;
    let maxY = 0;
    positions.forEach(pos => {
        minX = Math.min(minX, pos.x);
        minY = Math.min(minY, pos.y);
        maxX = Math.max(maxX, pos.x + cardWidth);
        maxY = Math.max(maxY, pos.y + cardHeight);
    });
    if (minX || minY) {
        positions.forEach((pos, id) => positions.set(id, { ...pos, x: pos.x - minX, y: pos.y - minY }));
    }

    return {
        positions,
        width: Math.max(cardWidth, maxX - minX),
        height: Math.max(cardHeight, maxY - minY),
        cardWidth,
        cardHeight,
        roots: rootIds
    };
}

/**
 * Smooth vertical cubic bezier between a parent's bottom-center and a child's
 * top-center. Both control points sit on the vertical midpoint so the curve
 * leaves/enters the cards perfectly perpendicular — no S-kinks, no drift.
 */
function _constellationConnectorPath(startX, startY, endX, endY) {
    const x1 = _constellationRound(startX);
    const y1 = _constellationRound(startY);
    const x2 = _constellationRound(endX);
    const y2 = _constellationRound(endY);
    const midY = _constellationRound(y1 + (y2 - y1) * 0.5);
    return `M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`;
}

function constellationEdgePath(from, to) {
    if (!from || !to) return '';
    return _constellationConnectorPath(from.x, from.y, to.x, to.y);
}

/**
 * Pure, layout-only connector builder kept for unit tests and previews. The
 * live canvas measures rendered cards instead (redrawConstellationEdges), so
 * padding offsets or cards that grow with long rules can never drift.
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
            path: constellationEdgePath(
                { x: parentPos.x + layout.cardWidth / 2, y: parentPos.y + layout.cardHeight },
                { x: pos.x + layout.cardWidth / 2, y: pos.y }
            )
        });
    });
    return edges;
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
 * Plans an atomic node delete.
 * - reparent: delete the node and re-attach direct children to its parent.
 * - branch:   delete the node plus every descendant.
 */
function constellationPlanNodeDelete(nodes, nodeId, mode = 'reparent') {
    const list = Array.isArray(nodes) ? nodes : [];
    const target = list.find(node => node && node.id === nodeId);
    if (!target) {
        return { valid: false, mode, deleteIds: [], updateIds: [], reparentTo: null };
    }
    if (mode === 'branch') {
        return {
            valid: true,
            mode: 'branch',
            deleteIds: [nodeId, ...constellationCollectDescendantIds(list, nodeId)],
            updateIds: [],
            reparentTo: null
        };
    }
    const children = list.filter(node => node && node.parentId === nodeId && node.id !== nodeId);
    return {
        valid: true,
        mode: 'reparent',
        deleteIds: [nodeId],
        updateIds: children.map(child => child.id),
        reparentTo: target.parentId || null
    };
}

function constellationPlanDomainDelete(nodes, domainId) {
    const list = Array.isArray(nodes) ? nodes : [];
    return list.filter(node => node && node.domainId === domainId).map(node => node.id);
}

/** Query + stage filter used by the dimming search on the canvas. */
function constellationNodeMatches(node, query, stageFilter) {
    if (!node) return false;
    const filter = stageFilter || 'all';
    if (filter === 'drilling' && constellationNormalizeStage(node.stage) !== 2) return false;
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
    localOnly: false,
    layout: null,
    view: { scale: 1, panX: 0, panY: 0 },
    renderedDomainId: null,
    needsFit: true,
    focusNodeId: null,
    advancePromptOpen: false,
    editSection: null,
    saveTimers: new Map(),
    drag: null,
    bound: false,
    promptResolver: null,
    confirmResolver: null,
    confirmOptions: [],
    resizeTimer: null,
    edgeObserver: null,
    observedEdgeTargets: []
};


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
    return Boolean(settings && settings.enableConstellation === true);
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

function _constellationLocalKeys(user) {
    return {
        domains: `${CONSTELLATION_LOCAL_PREFIX}_domains_${user}`,
        nodes: `${CONSTELLATION_LOCAL_PREFIX}_nodes_${user}`,
        active: `${CONSTELLATION_LOCAL_PREFIX}_active_${user}`
    };
}

function _constellationEnsureActiveDomain() {
    const keys = _constellationLocalKeys(_constellationUser());
    let stored = null;
    try { stored = localStorage.getItem(keys.active); } catch (e) {}
    if (stored && constellationState.domains.some(domain => domain.id === stored)) {
        constellationState.activeDomainId = stored;
    }
    if (constellationState.activeDomainId && constellationState.domains.some(domain => domain.id === constellationState.activeDomainId)) {
        return;
    }
    constellationState.activeDomainId = constellationState.domains.length ? constellationState.domains[0].id : null;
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
    constellationState.saveTimers.forEach(timer => clearTimeout(timer));
    constellationState.saveTimers.clear();
}

function constellationTeardown(redirect = true) {
    constellationTeardownListeners();
    _constellationTeardownEdgeObserver();
    constellationState.subscribed = false;
    constellationState.enabled = false;
    constellationState.selectedNodeId = null;
    constellationState.advancePromptOpen = false;
    constellationState.editSection = null;
    constellationState.drag = null;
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
    _constellationEnsureActiveDomain();

    constellationState.subscribed = true;
    _constellationSubscribe();
    _constellationBindStatic();
    renderConstellationView();
}

function constellationHandleSettingsChange() {
    const enabled = constellationIsEnabled();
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
            switchTab('constellation');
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

function _constellationSubscribe() {
    if (!_constellationFirestoreReady()) {
        constellationState.localOnly = true;
        _constellationSetSaveStatus('Local mode · saved on this device', 'warn');
        return;
    }
    const user = constellationState.user;
    try {
        const domainUnsub = db.collection('skillDomains').where('user', '==', user).onSnapshot(snapshot => {
            if (constellationState.user !== user) return;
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
            _constellationSetSaveStatus('Offline · local cache active', 'warn');
        });
        constellationState.listeners.push(domainUnsub);

        const nodeUnsub = db.collection('skillNodes').where('user', '==', user).onSnapshot(snapshot => {
            if (constellationState.user !== user) return;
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
            _constellationSetSaveStatus('Offline · local cache active', 'warn');
        });
        constellationState.listeners.push(nodeUnsub);
    } catch (e) {
        constellationState.localOnly = true;
        _constellationSetSaveStatus('Local mode · saved on this device', 'warn');
    }
}


// ----------------------------------------------------------------------------
// WRITE PIPELINE — optimistic state, debounced text, atomic batches
// ----------------------------------------------------------------------------

function _constellationNodeDoc(node) {
    const now = new Date().toISOString();
    return {
        user: constellationState.user,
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

function _constellationDomainDoc(domain) {
    return {
        user: constellationState.user,
        name: domain.name,
        accentColor: domain.accentColor,
        order: domain.order,
        createdAt: domain.createdAt || new Date().toISOString()
    };
}

function _constellationSetSaveStatus(text, tone) {
    const el = (typeof $ === 'function') ? $('constellation-save-status') : null;
    if (!el) return;
    el.innerText = text;
    const tones = {
        saving: 'text-[10px] font-mono font-bold text-amber-300',
        saved: 'text-[10px] font-mono font-bold text-emerald-400',
        warn: 'text-[10px] font-mono font-bold text-amber-300',
        error: 'text-[10px] font-mono font-bold text-rose-400'
    };
    el.className = tones[tone] || tones.saved;
}

function _constellationCanEdit(showMessage = true) {
    if (!constellationState.enabled) return false;
    if (constellationState.readOnly || !_constellationIsSelf()) {
        if (showMessage && typeof showToast === 'function') {
            const name = (typeof getUserDisplayName === 'function') ? getUserDisplayName(_constellationUser()) : _constellationUser();
            showToast({
                title: '🔒 Read-only Constellation',
                subtitle: `You are viewing ${escapeHtml(name)}'s skill map. Switch back to your card to edit.`,
                icon: '🔒',
                tier: 'silver',
                duration: 2600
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
    _constellationSetSaveStatus('Saving…', 'saving');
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
    _constellationSetSaveStatus('Saving…', 'saving');
    const nodeUser = constellationState.user;
    const ok = await _constellationWriteDoc('skillNodes', node.id, _constellationNodeDoc(node));
    if (constellationState.user !== nodeUser) return ok;
    _constellationPersistLocalCache();
    if (ok) {
        _constellationSetSaveStatus('Saved ✓', 'saved');
    } else if (constellationState.localOnly) {
        _constellationSetSaveStatus('Saved locally ✓', 'warn');
    } else {
        _constellationSetSaveStatus('Save failed', 'error');
    }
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
    const operations = [
        ...plan.updateIds.map(id => ({ type: 'update', id })),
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
                if (operation.type === 'update') batch.update(ref, { parentId: plan.reparentTo || null, updatedAt: stamp });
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
    try { localStorage.setItem(CONSTELLATION_SETTING_KEY, String(enabled)); } catch (e) {}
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
                title: '✦ Constellation Unlocked',
                subtitle: 'Your Breakthrough Skill Map is now in the sidebar. Every Keystone starts as a Spark.',
                icon: '✦',
                tier: 'gold',
                duration: 3200
            });
        }
    } else {
        constellationTeardown(true);
        if (typeof showToast === 'function') {
            showToast({
                title: '✦ Constellation Hidden',
                subtitle: 'The skill map is safely tucked away. Re-enable it anytime in Forge → Modules.',
                icon: '🌙',
                tier: 'silver',
                duration: 3000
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
    if (typeof switchTab === 'function' && typeof activeTab !== 'undefined' && activeTab !== 'constellation') switchTab('constellation');
}

function _constellationHandleResize() {
    if (typeof activeTab === 'undefined' || activeTab !== 'constellation') return;
    if (constellationState.resizeTimer) clearTimeout(constellationState.resizeTimer);
    constellationState.resizeTimer = setTimeout(() => {
        constellationState.resizeTimer = null;
        if (constellationState.needsFit) constellationFitAll(false);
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
        const title = $('constellation-confirm-title');
        const body = $('constellation-confirm-body');
        if (title) title.innerText = options.title || 'Are you sure?';
        if (body) body.innerHTML = options.body || '';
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
    const value = option ? (option.value === undefined ? option.label : option.value) : null;
    constellationState.confirmResolver = null;
    constellationState.confirmOptions = [];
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

function constellationSelectDomain(domainId, event) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (!_constellationDomainById(domainId)) return;
    constellationState.activeDomainId = domainId;
    constellationState.renderedDomainId = null;
    constellationState.needsFit = true;
    _constellationRememberActiveDomain();
    _constellationToggleDomainMenu(null, false);
    renderConstellationView();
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
    const ok = await _constellationWriteDoc('skillDomains', domain.id, _constellationDomainDoc(domain));
    if (typeof playTone === 'function') playTone('save');
    if (typeof showToast === 'function') {
        showToast({
            title: '✦ Domain Forged',
            subtitle: `${escapeHtml(domain.name)} is ready. Capture the first rule that makes it click.`,
            icon: '✦',
            tier: 'gold',
            duration: 2600
        });
    }
    if (!ok) _constellationSetSaveStatus('Saved locally ✓', 'warn');
}

async function constellationRenameDomain() {
    if (!_constellationCanEdit()) return;
    const domain = _constellationActiveDomain();
    if (!domain) return;
    _constellationToggleDomainMenu(null, false);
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
    const ok = await _constellationWriteDoc('skillDomains', domain.id, { name, user: constellationState.user });
    if (typeof playTone === 'function') playTone('save');
    if (typeof showToast === 'function') {
        showToast({ title: '✎ Domain Renamed', subtitle: `Now called “${escapeHtml(name)}”.`, icon: '✦', tier: 'silver', duration: 2200 });
    }
    if (!ok) _constellationSetSaveStatus('Saved locally ✓', 'warn');
}

async function constellationRequestDeleteDomain() {
    if (!_constellationCanEdit()) return;
    const domain = _constellationActiveDomain();
    if (!domain) return;
    _constellationToggleDomainMenu(null, false);
    const nodeIds = constellationPlanDomainDelete(constellationState.nodes, domain.id);
    const choice = await _constellationConfirm({
        title: `Delete “${domain.name}”?`,
        body: `This removes the domain and <strong class="text-slate-200">${nodeIds.length}</strong> breakthrough${nodeIds.length === 1 ? '' : 's'} in one atomic batch. Other domains stay untouched.`,
        options: [
            { value: 'delete', label: 'Delete domain + its breakthroughs', hint: 'This cannot be undone.', tone: 'danger' },
            { value: null, label: 'Cancel', hint: 'Keep the constellation intact.', tone: 'ghost' }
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
    const ok = await _constellationCommitDomainDelete(domain.id, nodeIds);
    if (typeof playTone === 'function') playTone('delete');
    if (typeof showToast === 'function') {
        showToast({
            title: '🗑 Domain Deleted',
            subtitle: `${escapeHtml(domain.name)} and ${nodeIds.length} breakthrough${nodeIds.length === 1 ? '' : 's'} removed ${ok ? 'from the cloud' : 'locally'}.`,
            icon: '🗑',
            tier: 'bronze',
            duration: 2800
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
            showToast({ title: '✦ Pick a domain first', subtitle: 'Add or select a skill domain to plant this breakthrough.', icon: '✦', tier: 'silver', duration: 2400 });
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
    openConstellationNode(node.id);
    if (typeof playTone === 'function') playTone('save');
    if (typeof showToast === 'function') {
        showToast({
            title: '✦ Spark Planted',
            subtitle: `“${escapeHtml(node.title)}” is now a Spark. Capture the rule that made it click.`,
            icon: '✦',
            tier: 'gold',
            duration: 2400
        });
    }
    setTimeout(() => {
        const input = $('constellation-node-title');
        if (input) { input.focus(); try { input.select(); } catch (e) {} }
    }, 220);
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

async function constellationTogglePin() {
    if (!_constellationCanEdit()) return;
    const node = _constellationFindNode(constellationState.selectedNodeId);
    if (!node) return;
    if (!node.pinned) {
        const pinnedInDomain = _constellationNodesForDomain(node.domainId).filter(item => item.pinned && item.id !== node.id);
        if (pinnedInDomain.length >= CONSTELLATION_MAX_PINNED) {
            if (typeof showToast === 'function') {
                showToast({
                    title: '✦ Two focus nodes is plenty',
                    subtitle: 'Unpin another breakthrough before pinning a third — calm focus beats clutter.',
                    icon: '✦',
                    tier: 'silver',
                    duration: 2800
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


async function constellationRequestDeleteNode() {
    if (!_constellationCanEdit()) return;
    const node = _constellationFindNode(constellationState.selectedNodeId);
    if (!node) return;

    const children = constellationState.nodes.filter(item => item.parentId === node.id);
    let mode = 'reparent';
    if (children.length) {
        const descendants = constellationCollectDescendantIds(constellationState.nodes, node.id);
        const result = await _constellationConfirm({
            title: `Delete “${node.title}”?`,
            body: `This breakthrough has <strong class="text-slate-200">${children.length}</strong> direct child branch${children.length === 1 ? '' : 'es'}. Choose how to protect the constellation:`,
            options: [
                {
                    value: 'reparent',
                    label: 'Re-parent children (safe)',
                    hint: `Attach them to ${node.parentId ? 'this node’s parent' : 'the root'} and delete only this node.`,
                    tone: 'primary'
                },
                {
                    value: 'branch',
                    label: 'Delete entire sub-branch',
                    hint: `Also delete ${descendants.length} descendant${descendants.length === 1 ? '' : 's'} in the same batch.`,
                    tone: 'danger'
                },
                { value: null, label: 'Cancel', hint: 'Keep everything as it is.', tone: 'ghost' }
            ]
        });
        if (!result) return;
        mode = result;
    } else {
        const result = await _constellationConfirm({
            title: `Delete “${node.title}”?`,
            body: 'This Spark has no child branches, so only this breakthrough will be removed.',
            options: [
                { value: 'reparent', label: 'Delete breakthrough', hint: 'This cannot be undone.', tone: 'danger' },
                { value: null, label: 'Cancel', hint: 'Keep this breakthrough.', tone: 'ghost' }
            ]
        });
        if (!result) return;
    }

    const plan = constellationPlanNodeDelete(constellationState.nodes, node.id, mode);
    if (!plan.valid) return;
    const stamp = new Date().toISOString();
    const deleted = new Set(plan.deleteIds);
    if (deleted.has(constellationState.selectedNodeId)) {
        _constellationCancelSave(node.id);
        constellationState.selectedNodeId = null;
        constellationState.advancePromptOpen = false;
        _constellationHideDrawer();
    }
    constellationState.nodes = constellationState.nodes.filter(item => !deleted.has(item.id));
    plan.updateIds.forEach(id => {
        const child = _constellationFindNode(id);
        if (child) { child.parentId = plan.reparentTo; child.updatedAt = stamp; }
    });
    _constellationPersistLocalCache();
    renderConstellationView();
    const ok = await _constellationCommitNodePlan(plan);
    if (typeof playTone === 'function') playTone('delete');

    if (typeof showToast === 'function') {
        const parentTitle = plan.reparentTo ? (_constellationFindNode(plan.reparentTo)?.title || 'the root') : 'the root';
        const subtitle = plan.mode === 'branch'
            ? `${plan.deleteIds.length} node${plan.deleteIds.length === 1 ? '' : 's'} removed ${ok ? 'atomically from the cloud' : 'locally'}.`
            : plan.updateIds.length
                ? `${plan.updateIds.length} child branch${plan.updateIds.length === 1 ? '' : 'es'} re-attached to “${escapeHtml(parentTitle)}”.`
                : 'Breakthrough removed cleanly.';
        showToast({ title: '🗑 Breakthrough Deleted', subtitle, icon: '🗑', tier: 'bronze', duration: 2800 });
    }
}


// ----------------------------------------------------------------------------
// VIEW RENDERING — header, domains, filters, auto-tiered canvas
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

/**
 * Offset of a rendered card inside the transformed stage. Walks the
 * offsetParent chain so nested wrappers can never skew the connector maths,
 * and never reads getBoundingClientRect (which would bake the pan/zoom
 * transform — and any CSS scale — into the measurement).
 */
function _constellationOffsetInside(el, root) {
    let x = 0;
    let y = 0;
    let current = el;
    let guard = 0;
    while (current && current !== root && guard < 32) {
        x += current.offsetLeft || 0;
        y += current.offsetTop || 0;
        current = current.offsetParent;
        guard += 1;
    }
    return { x, y };
}

/**
 * Rebuilds every parent → child connector from the *real* rendered card boxes.
 * The SVG layer and the cards share `.constellation-stage`, so the coordinates
 * are local to the same transformed container and stay pixel-perfect at 60%,
 * 100% and 140% zoom while panning.
 */
function redrawConstellationEdges() {
    if (typeof document === 'undefined') return;
    const svg = (typeof $ === 'function') ? $('constellation-edges') : null;
    const nodesEl = (typeof $ === 'function') ? $('constellation-nodes') : null;
    const stageEl = (typeof $ === 'function') ? $('constellation-stage') : null;
    if (!svg || !nodesEl || !stageEl) return;
    // Both layers must live inside the same transformed stage or nothing lines up.
    if (svg.parentNode !== stageEl || nodesEl.parentNode !== stageEl) return;

    while (svg.firstChild) svg.removeChild(svg.firstChild);

    const cardById = new Map();
    nodesEl.querySelectorAll('.constellation-node[data-node-id]').forEach(card => {
        const id = card.getAttribute('data-node-id');
        if (id) cardById.set(id, card);
    });
    if (!cardById.size) return;

    const nodeById = new Map();
    (constellationState.nodes || []).forEach(node => {
        if (node && node.id && !nodeById.has(node.id)) nodeById.set(node.id, node);
    });

    const ownerDocument = svg.ownerDocument || document;
    const fragment = ownerDocument.createDocumentFragment();
    cardById.forEach((cardEl, nodeId) => {
        const node = nodeById.get(nodeId);
        const parentId = node ? node.parentId : null;
        if (!parentId) return;
        const parentEl = cardById.get(parentId);
        const parentNode = nodeById.get(parentId);
        if (!parentEl || !parentNode) return;

        const parentBox = _constellationOffsetInside(parentEl, stageEl);
        const childBox = _constellationOffsetInside(cardEl, stageEl);
        const startX = parentBox.x + parentEl.offsetWidth / 2;
        const startY = parentBox.y + parentEl.offsetHeight;
        const endX = childBox.x + cardEl.offsetWidth / 2;
        const endY = childBox.y;

        const path = ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('class', constellationNormalizeStage(parentNode.stage) >= 4
            ? 'constellation-edge is-keystone'
            : 'constellation-edge');
        path.setAttribute('d', _constellationConnectorPath(startX, startY, endX, endY));
        fragment.appendChild(path);
    });
    svg.appendChild(fragment);
}

/**
 * Watches the stage box *and* every rendered card, so multi-line titles, long
 * Core Rules or late-loading webfonts can never shift a card out from under
 * its connector.
 */
function _constellationSyncEdgeObserver() {
    if (typeof ResizeObserver !== 'function') return;
    const stageEl = (typeof $ === 'function') ? $('constellation-stage') : null;
    const nodesEl = (typeof $ === 'function') ? $('constellation-nodes') : null;
    if (!stageEl) return;
    if (!constellationState.edgeObserver) {
        constellationState.edgeObserver = new ResizeObserver(() => _constellationNextFrame(redrawConstellationEdges));
    }
    const observer = constellationState.edgeObserver;
    (constellationState.observedEdgeTargets || []).forEach(el => {
        try { observer.unobserve(el); } catch (e) {}
    });
    const targets = [stageEl];
    if (nodesEl) nodesEl.querySelectorAll('.constellation-node').forEach(card => targets.push(card));
    targets.forEach(el => {
        try { observer.observe(el); } catch (e) {}
    });
    constellationState.observedEdgeTargets = targets;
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
    _constellationEnsureActiveDomain();
    _constellationRenderDomainBar();
    _constellationRenderProgress();
    _constellationRenderFilters();
    _constellationRenderCanvas();

    const readOnly = constellationState.readOnly || !_constellationIsSelf();
    ['constellation-create-root-btn', 'constellation-add-domain-btn'].forEach(id => {
        const el = $(id);
        if (el) el.classList.toggle('hidden', readOnly);
    });
    if (constellationState.selectedNodeId && !options.skipDrawer) _constellationRenderDrawer();
}

function _constellationRenderDomainBar() {
    const bar = $('constellation-domain-pills');
    if (!bar) return;
    const activeId = constellationState.activeDomainId;
    const readOnly = constellationState.readOnly || !_constellationIsSelf();
    if (!constellationState.domains.length) {
        bar.innerHTML = '<span class="text-[11px] text-slate-500 italic">No domains yet — name your first one.</span>';
        return;
    }
    bar.innerHTML = constellationState.domains.map(domain => {
        const isActive = domain.id === activeId;
        const accent = _constellationAccentColor(domain.accentColor);
        return `<div class="constellation-domain-chip ${isActive ? 'is-active' : ''}" data-accent="${escapeHtml(domain.accentColor)}" style="--constellation-accent:${accent}">
            <button type="button" class="constellation-domain-pill" onclick="constellationSelectDomain(${_constellationJsArg(domain.id)}, event)" aria-pressed="${isActive}">
                <span class="constellation-domain-dot" aria-hidden="true"></span>
                <span class="truncate">${escapeHtml(domain.name)}</span>
            </button>
            ${isActive && !readOnly ? `<button type="button" class="constellation-domain-menu-btn" onclick="constellationToggleDomainMenu(event)" aria-label="Domain options" title="Rename or delete domain">⋯</button>` : ''}
        </div>`;
    }).join('');
}

function _constellationRenderProgress() {
    const progressEl = $('constellation-progress-text');
    const quickEl = $('constellation-quick-jumps');
    const domain = _constellationActiveDomain();
    const stats = constellationComputeStats(constellationState.nodes, constellationState.activeDomainId);
    if (progressEl) {
        if (!domain) {
            progressEl.innerHTML = '<span class="text-slate-500">Every Keystone starts as a single Spark.</span>';
        } else {
            progressEl.innerHTML = `<span><strong class="text-slate-100">${stats.breakthroughs}</strong> Breakthrough${stats.breakthroughs === 1 ? '' : 's'}</span>
                <span class="constellation-progress-dot" aria-hidden="true">•</span>
                <span><strong class="text-amber-300">${stats.keystones}</strong> Keystone${stats.keystones === 1 ? '' : 's'} Forged</span>`;
        }
    }
    if (quickEl) {
        const pinnedDrilling = domain
            ? _constellationNodesForDomain().filter(node => node.pinned && constellationNormalizeStage(node.stage) === 2).slice(0, CONSTELLATION_MAX_PINNED)
            : [];
        quickEl.classList.toggle('hidden', pinnedDrilling.length === 0);
        quickEl.innerHTML = pinnedDrilling.map(node => `<button type="button" class="constellation-quick-jump" onclick="constellationJumpToNode(${_constellationJsArg(node.id)}, true)">
            <span aria-hidden="true">✦</span> <span class="truncate">${escapeHtml(node.title)}</span>
        </button>`).join('');
    }
}

function _constellationRenderFilters() {
    const search = $('constellation-search');
    if (search && document.activeElement !== search) search.value = constellationState.search;
    document.querySelectorAll('#constellation-stage-filters [data-stage]').forEach(button => {
        const isActive = button.dataset.stage === constellationState.stageFilter;
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    });
}

function constellationSetSearch(value) {
    constellationState.search = String(value || '');
    _constellationRenderCanvas();
}

function constellationSetStageFilter(filter) {
    constellationState.stageFilter = ['all', 'drilling', 'keystones'].includes(filter) ? filter : 'all';
    _constellationRenderFilters();
    _constellationRenderCanvas();
}


function _constellationRenderEmptyState(domain) {
    const title = $('constellation-empty-title');
    const copy = $('constellation-empty-copy');
    const button = $('constellation-empty-btn');
    const readOnly = constellationState.readOnly || !_constellationIsSelf();
    if (title) title.innerText = 'Every Keystone starts as a single Spark.';
    if (copy) {
        copy.innerText = domain
            ? `“${domain.name}” is ready. Capture your first breakthrough.`
            : 'Name your first domain, then capture the breakthrough that started it all.';
    }
    if (button) button.classList.toggle('hidden', readOnly);
}

function _constellationRenderCanvas() {
    const stageEl = $('constellation-stage');
    const nodesEl = $('constellation-nodes');
    const svg = $('constellation-edges');
    const empty = $('constellation-empty');
    const hud = $('constellation-hud');
    if (!stageEl || !nodesEl || !svg) return;

    const domain = _constellationActiveDomain();
    const nodes = _constellationNodesForDomain();
    const hasContent = Boolean(domain && nodes.length);
    if (empty) empty.classList.toggle('hidden', hasContent);
    if (hud) hud.classList.toggle('hidden', !hasContent);
    if (empty) _constellationRenderEmptyState(domain);

    if (!hasContent) {
        constellationState.layout = null;
        constellationState.renderedDomainId = null;
        constellationState.needsFit = true;
        stageEl.style.width = '100%';
        stageEl.style.height = '100%';
        stageEl.style.transform = '';
        nodesEl.innerHTML = '';
        while (svg.firstChild) svg.removeChild(svg.firstChild);
        // Release stale card references from the resize observer.
        _constellationSyncEdgeObserver();
        return;
    }

    const layout = constellationComputeLayout(nodes);
    constellationState.layout = layout;
    const padding = CONSTELLATION_PADDING;
    const width = layout.width + padding * 2;
    const height = layout.height + padding * 2;
    stageEl.style.width = `${width}px`;
    stageEl.style.height = `${height}px`;

    const hasFilter = Boolean(constellationState.search.trim()) || constellationState.stageFilter !== 'all';
    nodesEl.innerHTML = nodes.map(node => {
        const pos = layout.positions.get(node.id);
        if (!pos) return '';
        const stage = constellationNormalizeStage(node.stage);
        const meta = constellationStageMeta(stage);
        const dimmed = hasFilter && !constellationNodeMatches(node, constellationState.search, constellationState.stageFilter);
        const x = padding + pos.x;
        const y = padding + pos.y;
        return `<div class="constellation-node stage-${stage} ${node.pinned ? 'is-pinned' : ''} ${dimmed ? 'is-dimmed' : ''}" data-node-id="${escapeHtml(node.id)}" data-stage="${stage}" style="left:${_constellationRound(x)}px;top:${_constellationRound(y)}px;width:${layout.cardWidth}px">
            <button type="button" class="constellation-node-hit" onclick="openConstellationNode(${_constellationJsArg(node.id)})" aria-label="Open ${escapeHtml(node.title)}">
                <div class="constellation-node-top">
                    <span class="constellation-monogram" aria-hidden="true">${escapeHtml(constellationMonogram(node.title))}</span>
                    <span class="constellation-stage-chip">${stage} · ${meta.name}</span>
                    ${node.pinned ? '<span class="constellation-pin-dot" title="Pinned focus" aria-hidden="true">✦</span>' : ''}
                </div>
                <div class="constellation-node-title">${escapeHtml(node.title)}</div>
                <div class="constellation-node-rule">${escapeHtml(node.coreRule || 'Capture the rule that made this click.')}</div>
            </button>
            <button type="button" class="constellation-sprout" onclick="constellationSprout(event, ${_constellationJsArg(node.id)})" title="Sprout a child breakthrough" aria-label="Sprout a child breakthrough">+</button>
        </div>`;
    }).join('');

    // Connectors are measured from the rendered cards themselves — never from
    // the pre-layout positions — so the padding offset and any card that grows
    // with a multi-line title / long Core Rule stays perfectly anchored.
    redrawConstellationEdges();
    _constellationNextFrame(redrawConstellationEdges);
    _constellationSyncEdgeObserver();

    if (constellationState.focusNodeId) {
        const focusId = constellationState.focusNodeId;
        constellationState.focusNodeId = null;
        constellationState.renderedDomainId = domain.id;
        _constellationNextFrame(() => constellationCenterNode(focusId, true));
    } else if (constellationState.needsFit || constellationState.renderedDomainId !== domain.id) {
        constellationState.renderedDomainId = domain.id;
        _constellationNextFrame(() => constellationFitAll(false));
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

function _constellationApplyViewportTransform(animate) {
    const stageEl = $('constellation-stage');
    if (!stageEl) return;
    if (animate) {
        stageEl.classList.add('is-animating');
        setTimeout(() => stageEl.classList.remove('is-animating'), 420);
    }
    const { scale, panX, panY } = constellationState.view;
    stageEl.style.transform = `translate(${_constellationRound(panX)}px, ${_constellationRound(panY)}px) scale(${scale})`;
    const label = $('constellation-zoom-label');
    if (label) label.innerText = `${Math.round(scale * 100)}%`;
}

function _constellationSetScaleAround(nextScale, px, py, animate) {
    const clamped = _constellationClamp(nextScale, CONSTELLATION_ZOOM_MIN, CONSTELLATION_ZOOM_MAX);
    const current = constellationState.view;
    if (Math.abs(clamped - current.scale) < 0.0005) return;
    const worldX = (px - current.panX) / current.scale;
    const worldY = (py - current.panY) / current.scale;
    constellationState.view = {
        scale: clamped,
        panX: px - worldX * clamped,
        panY: py - worldY * clamped
    };
    _constellationApplyViewportTransform(animate);
}

function constellationZoomStep(direction) {
    const viewport = _constellationViewport();
    if (!viewport || !constellationState.layout) return;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    const factor = direction > 0 ? 1.14 : 1 / 1.14;
    _constellationSetScaleAround(constellationState.view.scale * factor, w / 2, h / 2, true);
}

function constellationResetZoom() {
    const viewport = _constellationViewport();
    const layout = constellationState.layout;
    if (!viewport || !layout) return;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    const contentW = layout.width + CONSTELLATION_PADDING * 2;
    const contentH = layout.height + CONSTELLATION_PADDING * 2;
    constellationState.view = {
        scale: 1,
        panX: (w - contentW) / 2,
        panY: Math.max(16, (h - contentH) / 2)
    };
    _constellationApplyViewportTransform(true);
}

function constellationFitAll(animate = true) {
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

function constellationCenterNode(nodeId, animate = true) {
    const viewport = _constellationViewport();
    const layout = constellationState.layout;
    const pos = layout && layout.positions.get(nodeId);
    if (!viewport || !pos) return;
    const w = viewport.clientWidth;
    const h = viewport.clientHeight;
    if (w < 40 || h < 40) return;
    const scale = _constellationClamp(Math.max(constellationState.view.scale, 0.82), CONSTELLATION_ZOOM_MIN, CONSTELLATION_ZOOM_MAX);
    const centerX = CONSTELLATION_PADDING + pos.x + layout.cardWidth / 2;
    const centerY = CONSTELLATION_PADDING + pos.y + layout.cardHeight / 2;
    constellationState.view = {
        scale,
        panX: w / 2 - centerX * scale,
        panY: h / 2 - centerY * scale
    };
    _constellationApplyViewportTransform(Boolean(animate));
}

function constellationJumpToNode(nodeId, openDrawer) {
    const node = _constellationFindNode(nodeId);
    if (!node) return;
    if (node.domainId && node.domainId !== constellationState.activeDomainId) {
        constellationState.activeDomainId = node.domainId;
        constellationState.renderedDomainId = null;
        constellationState.needsFit = true;
        _constellationRememberActiveDomain();
        renderConstellationView();
    }
    _constellationNextFrame(() => constellationCenterNode(nodeId, true));
    if (openDrawer) openConstellationNode(nodeId);
}


function _constellationOnPointerDown(event) {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === 'mouse') return;
    if (event.target && event.target.closest && event.target.closest('.constellation-hud, .constellation-node, .constellation-empty')) return;
    const viewport = _constellationViewport();
    if (!viewport) return;
    constellationState.drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        panX: constellationState.view.panX,
        panY: constellationState.view.panY
    };
    viewport.classList.add('is-panning');
    try { viewport.setPointerCapture(event.pointerId); } catch (e) {}
}

function _constellationOnPointerMove(event) {
    const drag = constellationState.drag;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    constellationState.view = {
        scale: constellationState.view.scale,
        panX: drag.panX + dx,
        panY: drag.panY + dy
    };
    _constellationApplyViewportTransform(false);
}

function _constellationEndPointer(event) {
    const viewport = _constellationViewport();
    if (viewport) {
        viewport.classList.remove('is-panning');
        try { if (event && event.pointerId !== undefined) viewport.releasePointerCapture(event.pointerId); } catch (e) {}
    }
    constellationState.drag = null;
}

function _constellationOnWheel(event) {
    if (!constellationState.layout) return;
    const viewport = _constellationViewport();
    if (!viewport) return;
    event.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    const nextScale = constellationState.view.scale * Math.exp(-delta * 0.0015);
    _constellationSetScaleAround(nextScale, px, py, false);
}

// ----------------------------------------------------------------------------
// STATIC EVENT BINDING (once per session)
// ----------------------------------------------------------------------------

function _constellationBindStatic() {
    if (constellationState.bound) return;
    constellationState.bound = true;

    const viewport = _constellationViewport();
    if (viewport && viewport.addEventListener) {
        viewport.addEventListener('pointerdown', _constellationOnPointerDown);
        viewport.addEventListener('pointermove', _constellationOnPointerMove);
        viewport.addEventListener('pointerup', _constellationEndPointer);
        viewport.addEventListener('pointercancel', _constellationEndPointer);
        viewport.addEventListener('wheel', _constellationOnWheel, { passive: false });
    }

    const drawer = (typeof $ === 'function') ? $('constellation-drawer') : null;
    if (drawer && drawer.addEventListener && drawer.dataset.constellationPasteBound !== 'true') {
        drawer.dataset.constellationPasteBound = 'true';
        drawer.addEventListener('paste', _constellationHandlePaste);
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

function _constellationOnKeyDown(event) {
    if (!event || event.key !== 'Escape') return;
    const imageModal = (typeof $ === 'function') ? $('constellation-image-modal') : null;
    if (imageModal && !imageModal.classList.contains('hidden')) {
        closeConstellationImage();
        return;
    }
    if (_constellationCloseConfirmWithoutChoice()) return;
    if (constellationState.promptResolver) {
        constellationCancelPrompt();
        return;
    }
    if (constellationState.selectedNodeId) closeConstellationDrawer();
}


// ----------------------------------------------------------------------------
// FIELD NOTE DRAWER — 4 sections, lineage traversal, optimistic edits
// ----------------------------------------------------------------------------

function _constellationSelectedNode() {
    return _constellationFindNode(constellationState.selectedNodeId);
}

function openConstellationNode(nodeId) {
    const node = _constellationFindNode(nodeId);
    if (!node) return;
    if (node.domainId && node.domainId !== constellationState.activeDomainId) {
        constellationState.activeDomainId = node.domainId;
        constellationState.renderedDomainId = null;
        constellationState.needsFit = true;
        _constellationRememberActiveDomain();
        renderConstellationView();
    }
    constellationState.selectedNodeId = node.id;
    constellationState.advancePromptOpen = false;
    constellationState.editSection = null;
    _constellationRenderDrawer();
    const drawer = $('constellation-drawer');
    const backdrop = $('constellation-drawer-backdrop');
    if (drawer) {
        drawer.classList.add('is-open');
        drawer.setAttribute('aria-hidden', 'false');
    }
    if (backdrop) backdrop.classList.add('is-open');
    _constellationNextFrame(() => constellationCenterNode(node.id, true));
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
    constellationState.selectedNodeId = null;
    constellationState.advancePromptOpen = false;
    constellationState.editSection = null;
    _constellationHideDrawer();
}

function _constellationDrawerChip(nodeId, label) {
    const node = _constellationFindNode(nodeId);
    if (!node) return '';
    return `<button type="button" class="constellation-lineage-chip" onclick="constellationJumpToNode(${_constellationJsArg(nodeId)}, true)" title="${escapeHtml(node.title)}">
        <span class="truncate">${escapeHtml(label)}</span>
    </button>`;
}


function _constellationDrawerHeader(node, domain) {
    const stage = constellationNormalizeStage(node.stage);
    const meta = constellationStageMeta(stage);
    const nextMeta = stage < 4 ? constellationStageMeta(stage + 1) : null;
    const readOnly = constellationState.readOnly || !_constellationIsSelf();
    const parent = node.parentId ? _constellationFindNode(node.parentId) : null;
    const children = constellationState.nodes.filter(item => item.parentId === node.id);
    const stepOptions = [];
    for (let step = 1; step < stage; step += 1) {
        stepOptions.push(`<option value="${step}">Stage ${step} · ${constellationStageMeta(step).name}</option>`);
    }
    return `<div class="constellation-drawer-header">
        <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-black uppercase tracking-widest text-amber-300 min-w-0 truncate">✦ ${escapeHtml(domain ? domain.name : 'Breakthrough')}</span>
            <button type="button" onclick="closeConstellationDrawer()" class="text-slate-400 hover:text-white text-sm font-black px-2 py-1 rounded-lg bg-slate-800/80 border border-slate-700 shrink-0" aria-label="Close field notes">✕</button>
        </div>
        ${readOnly ? `<p class="text-[10px] font-semibold text-amber-300/80">Read-only — viewing ${escapeHtml((typeof getUserDisplayName === 'function') ? getUserDisplayName(_constellationUser()) : _constellationUser())}'s map.</p>` : ''}
        <input id="constellation-node-title" type="text" maxlength="90" value="${escapeHtml(node.title)}" class="constellation-title-input" aria-label="Breakthrough title" ${readOnly ? 'disabled' : ''} oninput="constellationEditTitle(this.value)">
        <div class="flex flex-wrap items-center gap-2">
            <span class="constellation-stage-pill stage-${stage}">Stage ${stage} · ${meta.name}</span>
            <span class="text-[10px] font-semibold text-slate-500">${meta.tagline}</span>
            ${!readOnly ? `<button type="button" onclick="constellationTogglePin()" class="constellation-pin-btn ${node.pinned ? 'is-pinned' : ''}">${node.pinned ? '✦ Pinned focus' : '☆ Pin focus'}</button>` : ''}
        </div>
        <div class="constellation-lineage">
            <div class="flex flex-wrap items-center gap-1.5 min-w-0">
                <span class="constellation-lineage-label">← Built On:</span>
                ${parent ? _constellationDrawerChip(parent.id, parent.title) : '<span class="constellation-lineage-muted">Root of this branch</span>'}
            </div>
            <div class="flex flex-wrap items-center gap-1.5 min-w-0">
                <span class="constellation-lineage-label">Led To:</span>
                ${children.length
                    ? children.map(child => _constellationDrawerChip(child.id, `${child.title} →`)).join('')
                    : '<span class="constellation-lineage-muted">No branches yet — sprout one from the canvas.</span>'}
            </div>
        </div>
        ${!readOnly && stage < 4 ? `<div class="flex flex-wrap items-center gap-2">
            <button type="button" onclick="constellationBeginAdvance()" class="constellation-advance-btn">Advance Stage →</button>
            <span class="text-[10px] font-mono text-slate-500">Next: ${nextMeta.name}</span>
            ${stage > 1 ? `<select class="constellation-stepback-select" onchange="constellationStepBackStage(this.value)" aria-label="Step back a stage"><option value="">Step back…</option>${stepOptions.join('')}</select>` : ''}
        </div>` : ''}
        ${!readOnly && stage >= 4 && stage > 1 ? `<div class="flex flex-wrap items-center gap-2">
            <select class="constellation-stepback-select" onchange="constellationStepBackStage(this.value)" aria-label="Step back a stage"><option value="">Step back…</option>${stepOptions.join('')}</select>
        </div>` : ''}
        ${constellationState.advancePromptOpen && !readOnly && stage < 4 ? `<div class="constellation-advance-prompt">
            <label for="constellation-advance-note" class="constellation-advance-label">What clicked to earn ${nextMeta.name}?</label>
            <textarea id="constellation-advance-note" rows="2" class="constellation-textarea" placeholder="The rep, cue, or insight that made it click…"></textarea>
            <div class="flex flex-wrap items-center justify-end gap-2">
                <button type="button" onclick="constellationCancelAdvance()" class="constellation-ghost-btn px-3 py-1.5 rounded-lg text-[11px]">Cancel</button>
                <button type="button" onclick="constellationAdvanceStage()" class="theme-accent-btn px-3.5 py-1.5 rounded-lg text-[11px] font-black">Forge ${nextMeta.name} →</button>
            </div>
        </div>` : ''}
    </div>`;
}


function _constellationTime(value) {
    const iso = _constellationToIso(value);
    const time = iso ? new Date(iso).getTime() : 0;
    return Number.isFinite(time) ? time : 0;
}

/** Borderless, auto-grown editor shared by every prose section. */
function _constellationNoteEditor(field, value, maxLength, options = {}) {
    const isCore = options.variant === 'core';
    // Newlines in a placeholder must be encoded or browsers flatten them.
    const placeholder = escapeHtml(String(options.placeholder || '')).replace(/\n/g, '&#10;');
    return `<div class="constellation-edit-shell">
        <textarea id="constellation-edit-${field}" data-constellation-edit-field="${field}" rows="2" maxlength="${maxLength}" class="constellation-note-input${isCore ? ' is-core' : ''}" placeholder="${placeholder}" oninput="constellationHandleSectionInput('${field}', this)" onblur="constellationEndSectionEdit('${field}')" onkeydown="constellationHandleSectionKeydown(event, '${field}')">${escapeHtml(value)}</textarea>
        <div class="constellation-edit-actions">
            <span class="constellation-edit-hint">Auto-saves · ⌘/Ctrl + Enter to finish</span>
            <button type="button" class="constellation-done-btn" onclick="constellationEndSectionEdit('${field}')">Done</button>
        </div>
    </div>`;
}

/** Calm, borderless read typography — clicking it morphs into the editor. */
function _constellationReadBlock(field, value, options = {}) {
    const readOnly = Boolean(options.readOnly);
    const isCore = options.variant === 'core';
    const text = String(value || '').trim();
    const body = text
        ? `<p class="${isCore ? 'constellation-core-rule' : 'constellation-note-prose'}">${escapeHtml(text)}</p>`
        : `<p class="constellation-note-empty">${escapeHtml(String(options.placeholder || ''))}</p>`;
    const classes = isCore ? 'constellation-core-callout' : 'constellation-section-read';
    if (readOnly) return `<div class="${classes} is-readonly">${body}</div>`;
    const label = options.label ? ` aria-label="Edit ${escapeHtml(options.label)}"` : '';
    return `<div class="${classes}" role="button" tabindex="0"${label} onclick="constellationStartSectionEdit('${field}')" onkeydown="constellationSectionReadKeydown(event, '${field}')">${body}</div>`;
}

/** Shared read-mode copy so a section can re-render itself in place. */
const CONSTELLATION_SECTION_READ = Object.freeze({
    coreRule: Object.freeze({
        variant: 'core',
        label: 'core rule',
        placeholder: '+ Add the golden rule that made this click…'
    }),
    mechanics: Object.freeze({
        label: 'mechanics',
        placeholder: '+ Add mechanics or steps…'
    }),
    trapsAndFixes: Object.freeze({
        label: 'traps and fixes',
        placeholder: '+ Add a trap and the fix that neutralises it…'
    })
});

function _constellationDrawerSections(node) {
    const readOnly = constellationState.readOnly || !_constellationIsSelf();
    const checklist = node.checklist || [];
    const milestones = [...(node.milestones || [])].sort((a, b) => _constellationTime(b.date) - _constellationTime(a.date));
    const checklistHtml = checklist.length
        ? checklist.map(item => `<div class="constellation-check ${item.done ? 'is-done' : ''}">
            <label class="constellation-check-label">
                <input type="checkbox" ${item.done ? 'checked' : ''} ${readOnly ? 'disabled' : ''} onchange="constellationToggleChecklist(${_constellationJsArg(item.id)}, this.checked)">
                <span class="constellation-check-text">${escapeHtml(item.text)}</span>
            </label>
            ${!readOnly ? `<button type="button" class="constellation-check-remove" onclick="constellationRemoveChecklist(${_constellationJsArg(item.id)}, event)" aria-label="Remove criterion">×</button>` : ''}
        </div>`).join('')
        : '<p class="constellation-note-empty is-small">No criteria yet — add the first visible proof of mastery.</p>';

    const milestoneHtml = milestones.length
        ? milestones.map(milestone => {
            const stage = constellationNormalizeStage(milestone.stageReached);
            const meta = constellationStageMeta(stage);
            return `<div class="constellation-milestone">
                <div class="flex items-center justify-between gap-2">
                    <span class="constellation-milestone-date">${escapeHtml(constellationFormatDate(milestone.date))}</span>
                    <span class="constellation-milestone-stage">Stage ${stage} · ${meta.name}</span>
                    ${!readOnly ? `<button type="button" class="constellation-milestone-remove" onclick="constellationRemoveMilestone(${_constellationJsArg(milestone.id)}, event)" aria-label="Remove milestone">×</button>` : ''}
                </div>
                <p class="constellation-milestone-note">${escapeHtml(milestone.note) || 'Milestone captured.'}</p>
                ${milestone.imageDataUrl ? `<button type="button" class="constellation-proof" onclick="openConstellationImage(${_constellationJsArg(node.id)}, ${_constellationJsArg(milestone.id)})" title="Click to preview full size">
                    <img src="${milestone.imageDataUrl}" alt="Milestone proof screenshot" loading="lazy">
                </button>` : ''}
            </div>`;
        }).join('')
        : '<p class="constellation-note-empty is-small">No milestones yet. Log the moment it first clicked.</p>';

    const coreEditing = !readOnly && constellationState.editSection === 'coreRule';
    const mechanicsEditing = !readOnly && constellationState.editSection === 'mechanics';
    const trapsEditing = !readOnly && constellationState.editSection === 'trapsAndFixes';

    const coreBody = coreEditing
        ? _constellationNoteEditor('coreRule', node.coreRule, 280, { variant: 'core', placeholder: 'e.g. Values first, details second.' })
        : _constellationReadBlock('coreRule', node.coreRule, { ...CONSTELLATION_SECTION_READ.coreRule, readOnly });

    const mechanicsBody = mechanicsEditing
        ? _constellationNoteEditor('mechanics', node.mechanics, 4000, { placeholder: 'How the skill actually works, step by step…' })
        : _constellationReadBlock('mechanics', node.mechanics, { ...CONSTELLATION_SECTION_READ.mechanics, readOnly });

    const trapsBody = trapsEditing
        ? _constellationNoteEditor('trapsAndFixes', node.trapsAndFixes, 4000, { placeholder: 'Mistake → Fix\ne.g. Rushing values → Block 90 seconds before rendering.' })
        : _constellationReadBlock('trapsAndFixes', node.trapsAndFixes, { ...CONSTELLATION_SECTION_READ.trapsAndFixes, readOnly });

    const editButton = (field, label) => (readOnly || constellationState.editSection === field)
        ? ''
        : `<button type="button" class="constellation-edit-btn" onclick="constellationStartSectionEdit('${field}', event)" aria-label="Edit ${label}">Edit</button>`;

    return `<div class="constellation-drawer-sections">
        <section class="constellation-drawer-section">
            <div class="constellation-section-head">
                <span class="constellation-section-index">1</span>
                <div class="constellation-section-heading"><h3>Core Rule</h3><p>The 1–2 sentences shown on the canvas.</p></div>
                ${editButton('coreRule', 'core rule')}
            </div>
            <div data-constellation-section="coreRule">${coreBody}</div>
        </section>

        <section class="constellation-drawer-section">
            <div class="constellation-section-head">
                <span class="constellation-section-index">2</span>
                <div class="constellation-section-heading"><h3>Mechanics &amp; Mastery Checklist</h3><p>Step-by-step notes plus your own proof criteria.</p></div>
                ${editButton('mechanics', 'mechanics')}
            </div>
            <div data-constellation-section="mechanics">${mechanicsBody}</div>
            <div class="constellation-checklist">${checklistHtml}</div>
            ${!readOnly ? `<div class="constellation-add-criterion">
                <input id="constellation-checklist-input" type="text" maxlength="240" placeholder="+ Add criterion…" class="constellation-criterion-input" onkeydown="if(event.key==='Enter'){event.preventDefault();constellationAddChecklist();}">
                <button type="button" onclick="constellationAddChecklist()" class="constellation-add-btn">Add</button>
            </div>` : ''}
        </section>

        <section class="constellation-drawer-section">
            <div class="constellation-section-head">
                <span class="constellation-section-index">3</span>
                <div class="constellation-section-heading"><h3>Traps &amp; Fixes</h3><p>Recurring mistakes and the fix that neutralises them.</p></div>
                ${editButton('trapsAndFixes', 'traps and fixes')}
            </div>
            <div data-constellation-section="trapsAndFixes">${trapsBody}</div>
        </section>

        <section class="constellation-drawer-section">
            <div class="constellation-section-head">
                <span class="constellation-section-index">4</span>
                <div class="constellation-section-heading"><h3>Milestone Log &amp; Proof</h3><p>Dated breakthroughs, promotions, and clipboard screenshots.</p></div>
            </div>
            <div id="constellation-paste-zone" class="constellation-paste-zone" tabindex="0" role="note">
                <span class="constellation-paste-icon" aria-hidden="true">📋</span>
                <div class="min-w-0">
                    <strong>Paste a screenshot</strong>
                    <span>Ctrl+V / ⌘V — resized to 900px &amp; compressed under 180KB before saving.</span>
                </div>
            </div>
            ${!readOnly ? `<div class="constellation-add-criterion constellation-add-note">
                <textarea id="constellation-milestone-note" rows="1" maxlength="600" class="constellation-criterion-input" placeholder="+ Log what you proved today…" oninput="constellationAutoSizeNoteField(this)" onkeydown="if((event.metaKey||event.ctrlKey)&&event.key==='Enter'){event.preventDefault();constellationAddMilestone();}"></textarea>
                <button type="button" onclick="constellationAddMilestone()" class="constellation-add-btn">Log</button>
            </div>` : ''}
            <div class="constellation-milestones">${milestoneHtml}</div>
        </section>

        <div class="constellation-drawer-footer">
            <span class="text-[10px] font-mono text-slate-500">Updated ${escapeHtml(constellationFormatDate(node.updatedAt || node.createdAt))}</span>
            ${!readOnly ? `<button type="button" class="constellation-danger-btn px-3 py-1.5 rounded-lg text-[11px]" onclick="constellationRequestDeleteNode()">Delete breakthrough</button>` : ''}
        </div>
    </div>`;
}

function _constellationRenderDrawer() {
    const body = (typeof $ === 'function') ? $('constellation-drawer-body') : null;
    if (!body) return;
    const node = _constellationSelectedNode();
    if (!node) {
        body.innerHTML = '';
        constellationState.editSection = null;
        _constellationHideDrawer();
        return;
    }
    // Spectators can never hold an open inline editor.
    if (constellationState.readOnly || !_constellationIsSelf()) constellationState.editSection = null;
    const domain = _constellationDomainById(node.domainId);
    body.innerHTML = _constellationDrawerHeader(node, domain) + _constellationDrawerSections(node);
    const editingField = constellationState.editSection;
    if (editingField) {
        // A re-render (checklist toggle, pin, remote echo) must not collapse the
        // open editor back into a cramped scrollbar.
        _constellationNextFrame(() => {
            const editor = document.querySelector(`[data-constellation-edit-field="${editingField}"]`);
            if (editor) constellationAutoSizeNoteField(editor);
        });
    }
}


// ----------------------------------------------------------------------------
// OPTIMISTIC FIELD EDITS + DEBOUNCED PERSISTENCE
// ----------------------------------------------------------------------------

// ----------------------------------------------------------------------------
// READ-FIRST SECTION EDITING — click-to-edit morph, auto-grow, blur to save
// ----------------------------------------------------------------------------

const CONSTELLATION_EDITABLE_FIELDS = Object.freeze(['coreRule', 'mechanics', 'trapsAndFixes']);

/** Grow the borderless textarea to its content so it never scrolls internally. */
function constellationAutoSizeNoteField(el) {
    if (!el || !el.style) return;
    el.style.height = 'auto';
    const height = Number(el.scrollHeight) || 0;
    // +2px absorbs sub-pixel line-height rounding so the last line never clips.
    el.style.height = `${Math.max(height + 2, 0)}px`;
}

function constellationStartSectionEdit(field, event) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (!_constellationCanEdit()) return;
    if (!CONSTELLATION_EDITABLE_FIELDS.includes(field)) return;
    if (constellationState.editSection === field) return;
    constellationState.editSection = field;
    _constellationRenderDrawer();
    _constellationNextFrame(() => {
        const editor = document.querySelector(`[data-constellation-edit-field="${field}"]`);
        if (!editor) return;
        constellationAutoSizeNoteField(editor);
        try { editor.focus(); } catch (e) {}
        try {
            const end = editor.value.length;
            editor.setSelectionRange(end, end);
        } catch (e) {}
    });
}

function constellationHandleSectionInput(field, el) {
    if (!el) return;
    constellationAutoSizeNoteField(el);
    constellationEditField(field, el.value);
}

function constellationHandleSectionKeydown(event, field) {
    if (!event) return;
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        constellationEndSectionEdit(field);
        return;
    }
    if (event.key === 'Escape') {
        // Keep Escape local: finishing the edit must not also close the drawer.
        event.preventDefault();
        if (event.stopPropagation) event.stopPropagation();
        constellationEndSectionEdit(field);
    }
}

function constellationSectionReadKeydown(event, field) {
    if (!event) return;
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
        event.preventDefault();
        constellationStartSectionEdit(field);
    }
}

/** Saves the section and morphs it straight back into calm read typography. */
function constellationEndSectionEdit(field) {
    if (constellationState.editSection !== field) return;
    const editor = document.querySelector(`[data-constellation-edit-field="${field}"]`);
    if (editor) constellationEditField(field, editor.value);
    constellationState.editSection = null;
    const node = _constellationSelectedNode();
    const holder = document.querySelector(`[data-constellation-section="${field}"]`);
    const copy = CONSTELLATION_SECTION_READ[field];
    if (node && holder && copy) {
        // Swap only this section so clicking "Add criterion" (which blurs the
        // editor first) never loses the control the user just clicked.
        holder.innerHTML = _constellationReadBlock(field, node[field], {
            ...copy,
            readOnly: constellationState.readOnly || !_constellationIsSelf()
        });
        return;
    }
    _constellationRenderDrawer();
}

function constellationEditTitle(value) {
    if (!_constellationCanEdit(false)) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    const cleaned = String(value || '').replace(/\s+/g, ' ').slice(0, 90);
    node.title = cleaned || 'Untitled Breakthrough';
    node.updatedAt = new Date().toISOString();
    _constellationQueueNodeSave(node.id);
    _constellationRenderCanvas();
}

function constellationEditField(field, value) {
    if (!_constellationCanEdit(false)) return;
    if (!['coreRule', 'mechanics', 'trapsAndFixes'].includes(field)) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    const limits = { coreRule: 280, mechanics: 4000, trapsAndFixes: 4000 };
    node[field] = String(value || '').slice(0, limits[field] || 4000);
    node.updatedAt = new Date().toISOString();
    _constellationQueueNodeSave(node.id);
    _constellationRenderCanvas();
}

function constellationAddChecklist() {
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    const input = $('constellation-checklist-input');
    if (!node || !input) return;
    const text = String(input.value || '').trim();
    if (!text) return;
    node.checklist = node.checklist || [];
    node.checklist.push({ id: _constellationGenerateId('chk'), text: text.slice(0, 240), done: false });
    node.updatedAt = new Date().toISOString();
    input.value = '';
    _constellationRenderDrawer();
    _constellationRenderCanvas();
    _constellationPersistNode(node, { immediate: true });
    setTimeout(() => { const next = $('constellation-checklist-input'); if (next) next.focus(); }, 30);
    if (typeof playTone === 'function') playTone('save');
}

function constellationToggleChecklist(itemId, done) {
    if (!_constellationCanEdit(false)) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    const item = (node.checklist || []).find(entry => entry.id === itemId);
    if (!item) return;
    item.done = Boolean(done);
    node.updatedAt = new Date().toISOString();
    _constellationRenderDrawer();
    _constellationRenderCanvas();
    _constellationQueueNodeSave(node.id);
    if (typeof playTone === 'function') playTone(item.done ? 'save' : 'delete');
    if (item.done && node.checklist.every(entry => entry.done) && typeof showToast === 'function') {
        showToast({
            title: '✓ Checklist complete',
            subtitle: 'Every criterion is proven. Advance the stage when it feels earned — not before.',
            icon: '✓',
            tier: 'emerald',
            duration: 2600
        });
    }
}

function constellationRemoveChecklist(itemId, event) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    node.checklist = (node.checklist || []).filter(item => item.id !== itemId);
    node.updatedAt = new Date().toISOString();
    _constellationRenderDrawer();
    _constellationRenderCanvas();
    _constellationPersistNode(node, { immediate: true });
}

function constellationAddMilestone() {
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    const input = $('constellation-milestone-note');
    if (!node || !input) return;
    const note = String(input.value || '').trim();
    if (!note) {
        if (typeof showToast === 'function') {
            showToast({ title: '✍️ Add a few words', subtitle: 'Name the breakthrough so future-you remembers why it mattered.', icon: '✍️', tier: 'silver', duration: 2400 });
        }
        input.focus();
        return;
    }
    node.milestones = node.milestones || [];
    node.milestones.unshift({
        id: _constellationGenerateId('ms'),
        date: new Date().toISOString(),
        note: note.slice(0, 600),
        stageReached: constellationNormalizeStage(node.stage),
        imageDataUrl: null
    });
    node.updatedAt = new Date().toISOString();
    input.value = '';
    _constellationRenderDrawer();
    _constellationRenderCanvas();
    _constellationPersistNode(node, { immediate: true });
    setTimeout(() => { const next = $('constellation-milestone-note'); if (next) next.focus(); }, 30);
    if (typeof playTone === 'function') playTone('save');
    if (typeof showToast === 'function') {
        showToast({ title: '📓 Milestone Logged', subtitle: 'The proof is in the log. That is how mastery compounds.', icon: '📓', tier: 'gold', duration: 2200 });
    }
}

function constellationRemoveMilestone(milestoneId, event) {
    if (event && event.stopPropagation) event.stopPropagation();
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    node.milestones = (node.milestones || []).filter(item => item.id !== milestoneId);
    node.updatedAt = new Date().toISOString();
    _constellationRenderDrawer();
    _constellationRenderCanvas();
    _constellationPersistNode(node, { immediate: true });
    if (typeof playTone === 'function') playTone('delete');
}


// ----------------------------------------------------------------------------
// STAGE PROMOTION — milestone, canvas evolution, Web Audio chime
// ----------------------------------------------------------------------------

function _constellationFlashNode(nodeId) {
    const card = document.querySelector(`.constellation-node[data-node-id="${String(nodeId).replace(/"/g, '\\"')}"]`);
    if (!card) return;
    card.classList.add('is-promoted');
    setTimeout(() => card.classList.remove('is-promoted'), 1500);
}

function constellationBeginAdvance() {
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    if (!node || constellationNormalizeStage(node.stage) >= 4) return;
    constellationState.advancePromptOpen = true;
    _constellationRenderDrawer();
    setTimeout(() => {
        const note = $('constellation-advance-note');
        if (note) note.focus();
    }, 40);
}

function constellationCancelAdvance() {
    constellationState.advancePromptOpen = false;
    _constellationRenderDrawer();
}

async function constellationAdvanceStage() {
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    const currentStage = constellationNormalizeStage(node.stage);
    if (currentStage >= 4) return;
    const noteInput = $('constellation-advance-note');
    const note = String(noteInput ? noteInput.value : '').trim();
    if (!note) {
        if (typeof showToast === 'function') {
            showToast({ title: '✍️ What clicked?', subtitle: 'A few honest words keep the promotion earned.', icon: '✍️', tier: 'silver', duration: 2400 });
        }
        if (noteInput) noteInput.focus();
        return;
    }
    const nextMeta = constellationStageMeta(currentStage + 1);
    node.stage = nextMeta.stage;
    node.updatedAt = new Date().toISOString();
    node.milestones = node.milestones || [];
    node.milestones.unshift({
        id: _constellationGenerateId('ms'),
        date: new Date().toISOString(),
        note: `Promoted to ${nextMeta.name}: ${note.slice(0, 560)}`,
        stageReached: nextMeta.stage,
        imageDataUrl: null
    });
    constellationState.advancePromptOpen = false;
    renderConstellationView();
    await _constellationPersistNode(node, { immediate: true });
    _constellationFlashNode(node.id);
    constellationCenterNode(node.id, true);
    _constellationNextFrame(() => _constellationFlashNode(node.id));
    playConstellationChime(nextMeta.stage);

    const messages = {
        2: { title: '🔥 Drilling unlocked', subtitle: 'Reps are now compounding. Keep the reps honest.' },
        3: { title: '✨ Reliable achieved', subtitle: 'Locked in. The skill shows up on demand.' },
        4: { title: '✦ Keystone forged!', subtitle: 'Core pillar locked in. Second nature now.' }
    };
    const message = messages[nextMeta.stage];
    if (message && typeof showToast === 'function') {
        showToast({
            title: message.title,
            subtitle: message.subtitle,
            icon: nextMeta.stage === 4 ? '👑' : (nextMeta.stage === 3 ? '✨' : '🔥'),
            tier: nextMeta.stage === 4 ? 'aureum' : (nextMeta.stage === 3 ? 'gold' : 'silver'),
            duration: 3200
        });
    }
}

async function constellationStepBackStage(value) {
    const target = parseInt(value, 10);
    if (!Number.isFinite(target) || target < 1) return;
    if (!_constellationCanEdit()) return;
    const node = _constellationSelectedNode();
    if (!node) return;
    const currentStage = constellationNormalizeStage(node.stage);
    if (target >= currentStage) return;
    const targetMeta = constellationStageMeta(target);
    node.stage = target;
    node.updatedAt = new Date().toISOString();
    node.milestones = node.milestones || [];
    node.milestones.unshift({
        id: _constellationGenerateId('ms'),
        date: new Date().toISOString(),
        note: `Stepped back to ${targetMeta.name} to re-drill the fundamentals.`,
        stageReached: target,
        imageDataUrl: null
    });
    renderConstellationView();
    await _constellationPersistNode(node, { immediate: true });
    if (typeof playTone === 'function') playTone('delete');
    if (typeof showToast === 'function') {
        showToast({
            title: `↺ Back to ${targetMeta.name}`,
            subtitle: 'Honest calibration beats false mastery. Drill the basics again.',
            icon: '↺',
            tier: 'silver',
            duration: 2800
        });
    }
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
    _constellationSetSaveStatus('Compressing proof…', 'saving');
    let result = null;
    try {
        result = await _constellationCompressImage(file);
    } catch (e) {
        result = null;
    }
    if (!result) {
        _constellationSetSaveStatus('Proof not saved', 'error');
        if (typeof showToast === 'function') {
            showToast({
                title: '📎 Could not read that image',
                subtitle: 'Try a PNG or JPG screenshot — Aureum resizes and compresses it automatically.',
                icon: '📎',
                tier: 'silver',
                duration: 3200
            });
        }
        return;
    }
    if (!result.withinBounds) {
        _constellationSetSaveStatus('Proof too heavy', 'error');
        if (typeof showToast === 'function') {
            showToast({
                title: '📎 Screenshot still too heavy',
                subtitle: `Compressed to ${Math.max(1, Math.round(result.bytes / 1024))}KB, but Aureum safely stores proofs under 180KB. Try cropping the screenshot first.`,
                icon: '📎',
                tier: 'silver',
                duration: 4200
            });
        }
        return;
    }
    const used = _constellationTotalImageBytes(node);
    if (used + result.bytes > CONSTELLATION_IMAGE_BUDGET_BYTES) {
        _constellationSetSaveStatus('Proof storage nearly full', 'warn');
        if (typeof showToast === 'function') {
            showToast({
                title: '📎 Proof storage is nearly full',
                subtitle: 'Remove an older screenshot from this breakthrough before adding another, so the document stays safely under Firestore limits.',
                icon: '📎',
                tier: 'silver',
                duration: 4200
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
            subtitle: `Screenshot compressed to ${Math.max(1, Math.round(result.bytes / 1024))}KB and saved with the milestone.`,
            icon: '📎',
            tier: 'gold',
            duration: 2600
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
        constellationNormalizeStage,
        constellationStageMeta,
        constellationNormalizeAccent,
        constellationMonogram,
        constellationNormalizeDomain,
        constellationNormalizeNode,
        constellationComputeStats,
        constellationComputeLayout,
        constellationEdgePath,
        constellationBuildEdges,
        constellationCollectDescendantIds,
        constellationPlanNodeDelete,
        constellationPlanDomainDelete,
        constellationNodeMatches,
        constellationFormatDate,
        constellationDataUrlBytes
    };
}

