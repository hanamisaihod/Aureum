// ============================================================================
// AUREUM — Constellation Skill Map Unit Tests
// Run with: npm test
// ============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    constellationNormalizeStage,
    constellationStageMeta,
    constellationNormalizeDomain,
    constellationNormalizeNode,
    constellationComputeStats,
    constellationFocusSummary,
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
    constellationScaleAround,
    CONSTELLATION_ZOOM_MIN,
    CONSTELLATION_ZOOM_MAX,
    constellationDataUrlBytes,
    constellationNormalizeTabId,
    constellationResolveDropTarget,
    CONSTELLATION_DEFAULT_TAB,
    CONSTELLATION_TARGET_RADIUS,
    CONSTELLATION_RING_BASE,
    CONSTELLATION_RING_GAP,
    CONSTELLATION_CORE_RADIUS,
    CONSTELLATION_CARD_WIDTH,
    CONSTELLATION_CARD_HEIGHT,
    CONSTELLATION_HOLD_GRACE_MS,
    CONSTELLATION_HOLD_TOTAL_MS,
    CONSTELLATION_HOLD_FILL_MS,
    constellationState,
    _constellationOnKeyDown,
    _constellationOnWindowKeyDown,
    _constellationEscapeFromTextField
} = require('../js/constellation.js');

function node(id, parentId = null, extra = {}) {
    return {
        id,
        domainId: 'domain_a',
        parentId,
        title: id,
        coreRule: '',
        mechanics: '',
        checklist: [],
        trapsAndFixes: '',
        stage: 1,
        pinned: false,
        milestones: [],
        createdAt: '2026-11-01T10:00:00.000Z',
        updatedAt: '2026-11-01T10:00:00.000Z',
        ...extra
    };
}

test('normalises a partial node document with defensive defaults', () => {
    const doc = constellationNormalizeNode({ id: 'node_1', domainId: 'domain_a' });

    assert.equal(doc.id, 'node_1');
    assert.equal(doc.domainId, 'domain_a');
    assert.equal(doc.parentId, null);
    assert.equal(doc.title, 'Untitled Breakthrough');
    assert.equal(doc.coreRule, '');
    assert.equal(doc.stage, 1);
    assert.equal(doc.pinned, false);
    assert.deepEqual(doc.checklist, []);
    assert.deepEqual(doc.milestones, []);
});

test('normalises stages, checklists, pinned flags and milestone images safely', () => {
    const doc = constellationNormalizeNode({
        id: 'node_2',
        domainId: 'domain_a',
        stage: 99,
        pinned: 'yes',
        checklist: [{ id: 'c1', text: '  Outline values  ', done: 1 }, { text: '   ' }, null],
        milestones: [
            { id: 'm1', date: '2026-11-02T10:00:00.000Z', note: 'Clicked', stageReached: 9, imageDataUrl: 'https://evil.example/x.png' },
            { id: 'm2', note: 'Proof', imageDataUrl: 'data:image/webp;base64,AAAA' }
        ]
    });

    assert.equal(doc.stage, 4);
    assert.equal(doc.pinned, true);
    assert.deepEqual(doc.checklist, [{ id: 'c1', text: 'Outline values', done: true }]);
    assert.equal(doc.milestones.length, 2);
    assert.equal(doc.milestones[0].stageReached, 4);
    assert.equal(doc.milestones[0].imageDataUrl, null);
    assert.equal(doc.milestones[1].imageDataUrl, 'data:image/webp;base64,AAAA');
});

test('clamps stages and resolves stage metadata', () => {
    assert.equal(constellationNormalizeStage(-4), 1);
    assert.equal(constellationNormalizeStage(0), 1);
    assert.equal(constellationNormalizeStage('3'), 3);
    assert.equal(constellationNormalizeStage(4.8), 4);
    assert.equal(constellationStageMeta(1).name, 'Spark');
    assert.equal(constellationStageMeta(2).name, 'Drilling');
    assert.equal(constellationStageMeta(3).name, 'Reliable');
    assert.equal(constellationStageMeta(4).name, 'Keystone');
});

test('circular node geometry and hold timing stay in lockstep', () => {
    // One square 176px card = a true circle in CSS; the layout reserves the same
    // box, and the hit button's 26px side padding keeps every text row inside it.
    assert.equal(CONSTELLATION_CARD_WIDTH, 176);
    assert.equal(CONSTELLATION_CARD_HEIGHT, 176);

    // 140ms grace, then the remaining 860ms fills the radial progress ring.
    assert.equal(CONSTELLATION_HOLD_GRACE_MS, 140);
    assert.equal(CONSTELLATION_HOLD_TOTAL_MS, 1000);
    assert.equal(CONSTELLATION_HOLD_FILL_MS, 860);
    assert.equal(CONSTELLATION_HOLD_GRACE_MS + CONSTELLATION_HOLD_FILL_MS, CONSTELLATION_HOLD_TOTAL_MS);
});

test('normalises domains with accent token fallbacks', () => {
    const doc = constellationNormalizeDomain({ id: 'd1', name: '  Illustration  ', accentColor: 'neon' }, 2);
    assert.equal(doc.id, 'd1');
    assert.equal(doc.name, 'Illustration');
    assert.equal(doc.accentColor, 'emerald');
    assert.equal(doc.order, 2);

    const known = constellationNormalizeDomain({ name: 'Engineering', accentColor: 'sky' });
    assert.equal(known.accentColor, 'sky');
});

const RING_ONE = CONSTELLATION_RING_BASE + CONSTELLATION_RING_GAP;
const distanceFromCentre = (layout, position) => Math.hypot(
    position.x - layout.center.x,
    position.y - layout.center.y
);

test('radial layout pins a lone root to the origin and orbits children outward', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'root'), node('a1', 'a')];
    const layout = constellationComputeLayout(nodes);

    assert.equal(layout.positions.size, 4);
    const root = layout.positions.get('root');
    const a = layout.positions.get('a');
    const b = layout.positions.get('b');
    const a1 = layout.positions.get('a1');

    // One root = the literal centre of the circle, dead-centre in the bounds.
    assert.equal(root.x, layout.center.x);
    assert.equal(root.y, layout.center.y);
    assert.equal(root.radius, 0);
    assert.equal(root.depth, 0);

    assert.equal(a.depth, 1);
    assert.equal(b.depth, 1);
    assert.equal(a1.depth, 2);

    // Children sit on the first orbital ring, grandchildren on the next one.
    assert.ok(Math.abs(distanceFromCentre(layout, a) - RING_ONE) < 0.6, 'child radius === baseRadius + 1 * ringGap');
    assert.ok(distanceFromCentre(layout, a1) > distanceFromCentre(layout, a), 'grandchildren orbit wider');
    assert.ok(Math.abs(a.angle - b.angle) > 0.5, 'sibling wedges never collapse into each other');

    // Every 2π is handed out exactly once from the root.
    assert.ok(Math.abs(root.span - Math.PI * 2) < 1e-9);
    assert.ok(Math.abs((a.span + b.span) - Math.PI * 2) < 1e-9);
});

test('radial layout spreads multiple roots on the core circle with leaf-weighted wedges', () => {
    const nodes = [
        node('big'),
        node('b1', 'big'),
        node('b2', 'big'),
        node('b3', 'big'),
        node('deep', 'b1'),
        node('tiny')
    ];
    const layout = constellationComputeLayout(nodes);
    const big = layout.positions.get('big');
    const tiny = layout.positions.get('tiny');

    assert.equal(big.depth, 0);
    assert.equal(tiny.depth, 0);
    assert.ok(Math.abs(distanceFromCentre(layout, big) - CONSTELLATION_CORE_RADIUS) < 0.6, 'roots ride the core circle');
    assert.ok(Math.abs(distanceFromCentre(layout, tiny) - CONSTELLATION_CORE_RADIUS) < 0.6);

    // Three leaves vs one leaf: the fat branch earns three times the wedge.
    assert.ok(big.span > tiny.span);
    assert.ok(Math.abs(big.span - tiny.span * 3) < 1e-9);
    assert.ok(layout.rings.includes(CONSTELLATION_CORE_RADIUS), 'the core circle is drawn as an orbit ring');
    assert.deepEqual(layout.rings, [...layout.rings].sort((x, y) => x - y));
});

test('radial layout degrades gracefully for orphans and cycles', () => {
    const nodes = [node('root'), node('orphan', 'missing_parent'), node('x', 'y'), node('y', 'x')];
    const layout = constellationComputeLayout(nodes);

    assert.equal(layout.positions.size, 4);
    assert.ok(layout.positions.has('orphan'));
    assert.ok(layout.positions.has('x'));
    assert.ok(layout.positions.has('y'));
    layout.positions.forEach(position => {
        assert.ok(Number.isFinite(position.x));
        assert.ok(Number.isFinite(position.y));
        assert.ok(Number.isFinite(position.angle));
        assert.ok(Number.isFinite(position.radius));
    });
    // Bounds stay symmetric so the orbit rings stay concentric with the canvas.
    assert.ok(Math.abs(layout.center.x - layout.width / 2) < 0.001);
    assert.ok(Math.abs(layout.center.y - layout.height / 2) < 0.001);
});

test('builds straight razor connectors anchored to card centres', () => {
    const nodes = [node('root', null, { stage: 4 }), node('child', 'root', { stage: 2 })];
    const layout = constellationComputeLayout(nodes);
    const edges = constellationBuildEdges(nodes, layout);
    const rootPos = layout.positions.get('root');
    const childPos = layout.positions.get('child');

    assert.equal(edges.length, 1);
    assert.equal(edges[0].parentId, 'root');
    assert.equal(edges[0].childId, 'child');
    assert.equal(edges[0].parentStage, 4);
    assert.equal(edges[0].childStage, 2);

    // Centre-to-centre: the line starts and ends on both card centres.
    assert.equal(edges[0].x1, rootPos.x);
    assert.equal(edges[0].y1, rootPos.y);
    assert.equal(edges[0].x2, childPos.x);
    assert.equal(edges[0].y2, childPos.y);
    assert.match(edges[0].path, /^M -?\d+(\.\d+)? -?\d+(\.\d+)? L -?\d+(\.\d+)? -?\d+(\.\d+)?$/);

    assert.equal(constellationEdgeLine({ x: 10, y: 20 }, { x: 10, y: 120 }), 'M 10 20 L 10 120');
    assert.equal(constellationEdgeLine({ x: 100, y: 0 }, { x: 40, y: 200 }), 'M 100 0 L 40 200');
    assert.equal(constellationEdgeLine(null, { x: 1, y: 2 }), '');
});

test('routes focus-mode highways to the far end of every connected line', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'a'), node('c', 'root')];
    const edges = constellationBuildEdges(nodes, constellationComputeLayout(nodes));
    const focused = 'a';

    // Both the incoming (root→a) and outgoing (a→b) lines become highways.
    const targets = edges
        .map(edge => constellationHighwayTarget(edge, focused))
        .filter(Boolean)
        .sort();
    assert.deepEqual(targets, ['b', 'root']);

    // Lines that never touch the focus stay inert.
    const unrelated = edges.find(edge => edge.childId === 'c');
    assert.equal(constellationHighwayTarget(unrelated, focused), null);
    assert.equal(constellationHighwayTarget(edges[0], null), null);
    assert.equal(constellationHighwayTarget(null, focused), null);
});

test('collects every descendant exactly once and survives cycles', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'a'), node('c', 'b'), node('d', 'root')];
    const descendants = constellationCollectDescendantIds(nodes, 'root').sort();
    assert.deepEqual(descendants, ['a', 'b', 'c', 'd']);

    const cyclic = [node('x', 'y'), node('y', 'x')];
    assert.deepEqual(constellationCollectDescendantIds(cyclic, 'x').sort(), ['y']);
});

test('plans safe re-parent deletes and full sub-branch deletes', () => {
    const nodes = [node('root'), node('mid', 'root'), node('leaf', 'mid'), node('leaf2', 'mid')];

    const reparent = constellationPlanNodeDelete(nodes, 'mid', 'reparent');
    assert.equal(reparent.valid, true);
    assert.equal(reparent.mode, 'reparent');
    assert.deepEqual(reparent.deleteIds, ['mid']);
    assert.deepEqual(reparent.updateIds.sort(), ['leaf', 'leaf2']);
    assert.equal(reparent.reparentTo, 'root');

    const branch = constellationPlanNodeDelete(nodes, 'mid', 'branch');
    assert.equal(branch.valid, true);
    assert.equal(branch.mode, 'branch');
    assert.deepEqual(branch.deleteIds.sort(), ['leaf', 'leaf2', 'mid']);
    assert.deepEqual(branch.updateIds, []);

    const missing = constellationPlanNodeDelete(nodes, 'nope', 'reparent');
    assert.equal(missing.valid, false);
    assert.deepEqual(missing.deleteIds, []);
});

test('plans cycle-proof hold-to-re-parent moves including detach to root', () => {
    const nodes = [
        node('t1a'),
        node('t1b'),
        node('t2', 't1a'),
        node('t3', 't2'),
        node('foreign', null, { domainId: 'domain_b' })
    ];

    const move = constellationPlanReparent(nodes, 't1a', 't1b');
    assert.deepEqual(move, { valid: true, sourceId: 't1a', parentId: 't1b', changed: true });

    const detach = constellationPlanReparent(nodes, 't2', null);
    assert.equal(detach.valid, true);
    assert.equal(detach.parentId, null);
    assert.equal(detach.changed, true);

    const unchanged = constellationPlanReparent(nodes, 't2', 't1a');
    assert.equal(unchanged.valid, true);
    assert.equal(unchanged.changed, false);

    assert.equal(constellationPlanReparent(nodes, 't1a', 't1a').valid, false, 'self is never a target');
    assert.equal(constellationPlanReparent(nodes, 't1a', 't3').valid, false, 'descendants are never targets');
    assert.equal(constellationPlanReparent(nodes, 't1a', 'foreign').valid, false, 'other domains are never targets');
    assert.equal(constellationPlanReparent(nodes, 'missing', null).valid, false);
});

test('promote delete lifts the oldest child and nests every sibling beneath it', () => {
    const nodes = [
        node('t1', null, { createdAt: '2026-11-01T09:00:00.000Z' }),
        node('first', 't1', { createdAt: '2026-11-01T10:00:00.000Z' }),
        node('second', 't1', { createdAt: '2026-11-02T10:00:00.000Z' }),
        node('third', 't1', { createdAt: '2026-11-03T10:00:00.000Z' }),
        node('deep', 'first')
    ];

    const plan = constellationPlanNodeDelete(nodes, 't1', 'promote');
    assert.equal(plan.valid, true);
    assert.equal(plan.mode, 'promote');
    assert.deepEqual(plan.deleteIds, ['t1']);
    assert.equal(plan.promotedId, 'first');
    assert.equal(plan.reparentTo, null);
    assert.deepEqual(plan.updates, [
        { id: 'first', parentId: null },
        { id: 'second', parentId: 'first' },
        { id: 'third', parentId: 'first' }
    ]);
    assert.deepEqual(plan.updateIds, ['first', 'second', 'third']);

    // T1 with no children cannot promote; the modal never offers it.
    assert.equal(constellationPlanNodeDelete(nodes, 'deep', 'promote').valid, false);

    // A nested node keeps its tier: the promoted child inherits the parent link.
    const nested = [
        node('root'), node('branch', 'root'), node('a', 'branch'), node('b', 'branch')
    ];
    const nestedPlan = constellationPlanNodeDelete(nested, 'branch', 'promote');
    assert.deepEqual(nestedPlan.updates, [
        { id: 'a', parentId: 'root' },
        { id: 'b', parentId: 'a' }
    ]);
});

test('reparent delete plans expose per-node updates too', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'a'), node('c', 'a')];
    const plan = constellationPlanNodeDelete(nodes, 'a', 'reparent');
    assert.deepEqual(plan.updates, [
        { id: 'b', parentId: 'root' },
        { id: 'c', parentId: 'root' }
    ]);
    assert.deepEqual(plan.updateIds, ['b', 'c']);
});

test('plan update payloads are batch-safe and never invent parents', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'a'), node('c', 'a')];

    const branch = constellationPlanNodeDelete(nodes, 'a', 'branch');
    assert.deepEqual(constellationPlanUpdates(branch), []);

    const reparent = constellationPlanNodeDelete(nodes, 'a', 'reparent', '');
    assert.deepEqual(constellationPlanUpdates(reparent), [
        { id: 'b', parentId: null },
        { id: 'c', parentId: null }
    ]);

    const promote = constellationPlanNodeDelete(nodes, 'a', 'promote');
    assert.deepEqual(constellationPlanUpdates(promote), [
        { id: 'b', parentId: 'root' },
        { id: 'c', parentId: 'b' }
    ]);
    assert.deepEqual(constellationPlanUpdates(null), []);
    assert.deepEqual(constellationPlanUpdates({ valid: false }), []);
});
test('plans domain deletion by collecting every node in that domain', () => {
    const nodes = [node('a'), node('b'), node('c', null, { domainId: 'domain_b' })];
    assert.deepEqual(constellationPlanDomainDelete(nodes, 'domain_a').sort(), ['a', 'b']);
    assert.deepEqual(constellationPlanDomainDelete(nodes, 'domain_b'), ['c']);
});

test('guards re-parenting with a self-inclusive descendant set', () => {
    const nodes = [node('root'), node('t1', 'root'), node('t2', 't1'), node('t3', 't2')];
    const blocked = constellationGetDescendantIds('t1', nodes);
    assert.deepEqual([...blocked].sort(), ['t1', 't2', 't3']);
    assert.equal(blocked.has('root'), false);

    // Corrupt loop terminates instead of recursing forever.
    const cyclic = [node('x', 'y'), node('y', 'x')];
    assert.deepEqual([...constellationGetDescendantIds('x', cyclic)].sort(), ['x', 'y']);
});

test('parent candidates stay inside the domain and never offer a descendant', () => {
    const nodes = [
        node('t1a', null, { stage: 1, title: 'Alpha' }),
        node('t1b', null, { stage: 1, title: 'Beta' }),
        node('t2', 't1a', { stage: 2, title: 'Child' }),
        node('t3', 't2', { stage: 3, title: 'Grandchild' }),
        node('other', null, { domainId: 'domain_b', title: 'Foreign' })
    ];
    const candidates = constellationParentCandidates(nodes, 't1a').map(entry => entry.id);
    assert.deepEqual(candidates, ['t1b'], 'self, descendants and other domains are excluded');

    const forLeaf = constellationParentCandidates(nodes, 't3').map(entry => entry.id);
    assert.deepEqual(forLeaf.sort(), ['t1a', 't1b', 't2']);
    assert.deepEqual(constellationParentCandidates(nodes, 'missing'), []);
});

test('delete plans honour an explicit target parent and refuse descendants', () => {
    const nodes = [node('root'), node('t1a', 'root'), node('t1b', 'root'), node('t2', 't1a'), node('t3', 't2')];

    const siblingTarget = constellationPlanNodeDelete(nodes, 't1a', 'reparent', 't1b');
    assert.equal(siblingTarget.reparentTo, 't1b');
    assert.deepEqual(siblingTarget.updateIds, ['t2']);
    assert.deepEqual(siblingTarget.deleteIds, ['t1a']);

    const selfTarget = constellationPlanNodeDelete(nodes, 't1a', 'reparent', 't1a');
    assert.equal(selfTarget.reparentTo, 'root', 'a self target falls back to the current parent');

    const descendantTarget = constellationPlanNodeDelete(nodes, 't1a', 'reparent', 't3');
    assert.equal(descendantTarget.reparentTo, 'root', 'a descendant target falls back to the current parent');

    const rootTarget = constellationPlanNodeDelete(nodes, 't1a', 'reparent', '');
    assert.equal(rootTarget.reparentTo, null, 'an empty target detaches the children to Center');

    const branch = constellationPlanNodeDelete(nodes, 't2', 'branch');
    assert.deepEqual(branch.deleteIds.sort(), ['t2', 't3']);
});

test('neural pulse specs are deterministic, varied and start mid-flight', () => {
    const first = constellationPulseSpecs('node_abc');
    const second = constellationPulseSpecs('node_abc');
    assert.deepEqual(first, second, 'same child id always yields the same particles');
    assert.ok(first.length >= 1 && first.length <= 2);

    const ids = ['node_a', 'node_b', 'node_c', 'node_d', 'node_e', 'node_f'];
    const sightings = ids.flatMap(id => constellationPulseSpecs(id));
    const durations = new Set(sightings.map(spec => spec.dur));
    assert.ok(durations.size > 1, 'travel durations vary per branch');

    sightings.forEach(spec => {
        assert.ok(spec.r >= 1.6 && spec.r <= 3.2, `radius in range (${spec.r})`);
        assert.ok(spec.dur >= 2.8 && spec.dur <= 6.0, `duration in range (${spec.dur})`);
        assert.ok(spec.begin < 0 && spec.begin >= -6.0, `negative start delay (${spec.begin})`);
    });

    assert.deepEqual(constellationPulseSpecs(''), constellationPulseSpecs(''), 'blank ids still parse');
});

test('computes progress counters and honours search + stage filters', () => {
    const nodes = [
        node('spark', null, { stage: 1, checklist: [{ id: 'c1', text: 'one', done: true }] }),
        node('drill', null, { stage: 2, pinned: true }),
        node('reliable', null, { stage: 3, pinned: true }),
        node('keystone', null, { stage: 4, coreRule: 'Values first' })
    ];
    const stats = constellationComputeStats(nodes, 'domain_a');
    assert.equal(stats.breakthroughs, 4);
    assert.equal(stats.keystones, 1);
    assert.equal(stats.drilling, 1);
    assert.equal(stats.pinned, 2);
    assert.equal(stats.checklistDone, 1);
    assert.equal(stats.checklistTotal, 1);

    assert.equal(constellationNodeMatches(nodes[3], 'values', 'all'), true);
    assert.equal(constellationNodeMatches(nodes[3], 'values', 'drilling'), false);
    assert.equal(constellationNodeMatches(nodes[3], '', 'keystones'), true);
    assert.equal(constellationNodeMatches(nodes[1], '', 'drilling'), true);
    // Stage 3 filter: Reliable nodes only, nothing else leaks through.
    assert.equal(constellationNodeMatches(nodes[2], '', 'reliable'), true);
    assert.equal(constellationNodeMatches(nodes[2], 'reliable', 'reliable'), true);
    assert.equal(constellationNodeMatches(nodes[1], '', 'reliable'), false);
    assert.equal(constellationNodeMatches(nodes[3], '', 'reliable'), false);
    // Spark filter: stage 1 only — the dropdown's first stage option.
    assert.equal(constellationNodeMatches(nodes[0], '', 'spark'), true);
    assert.equal(constellationNodeMatches(nodes[1], '', 'spark'), false);
    assert.equal(constellationNodeMatches(nodes[2], '', 'spark'), false);
    assert.equal(constellationNodeMatches(nodes[3], '', 'spark'), false);
});

test('focus summary feeds the left panel: mastery, branch, lineage and recency', () => {
    const parent = node('root', null, { stage: 4, title: 'Foundations', updatedAt: '2026-11-03T08:00:00.000Z' });
    const child = node('child', 'root', {
        stage: 2,
        title: 'Shadow study',
        checklist: [
            { id: 'c1', text: 'Block in', done: true },
            { id: 'c2', text: 'Value pass', done: true },
            { id: 'c3', text: 'Render', done: false }
        ],
        milestones: [
            { id: 'm1', date: '2026-11-02T10:00:00.000Z', note: 'First pass' },
            { id: 'm2', date: '2026-11-04T10:00:00.000Z', note: '' }
        ],
        createdAt: '2026-11-01T10:00:00.000Z',
        updatedAt: null
    });
    const sibling = node('sibling', 'root');
    const foreign = node('foreign', 'child', { domainId: 'domain_b' });

    const summary = constellationFocusSummary(child, [parent, child, sibling, foreign]);
    assert.equal(summary.stage, 2);
    assert.equal(summary.masteryDone, 2);
    assert.equal(summary.masteryTotal, 3);
    assert.equal(summary.masteryPercent, 67);
    assert.equal(summary.children, 0, 'children of another domain never count');
    assert.equal(summary.milestones, 2);
    assert.equal(summary.lastTouched, '2026-11-01T10:00:00.000Z', 'falls back to createdAt');
    assert.equal(summary.parentId, 'root');
    assert.equal(summary.parentTitle, 'Foundations');

    const rootSummary = constellationFocusSummary(parent, [parent, child, sibling]);
    assert.equal(rootSummary.parentId, null);
    assert.equal(rootSummary.children, 2, 'only this domain’s children are counted');
    assert.equal(rootSummary.masteryTotal, 0);
    assert.equal(rootSummary.masteryPercent, 0);
    assert.equal(rootSummary.lastTouched, '2026-11-03T08:00:00.000Z');

    // Defensive: a missing node or list never throws.
    const empty = constellationFocusSummary(null, null);
    assert.equal(empty.stage, 1);
    assert.equal(empty.children, 0);
    assert.equal(empty.milestones, 0);
    assert.equal(empty.masteryPercent, 0);
    assert.equal(empty.lastTouched, null);
    assert.equal(empty.parentId, null);
});

test('zoom slider maths scale around the viewport centre at 40%–160%', () => {
    // The slider spans 40%..160%, matching the HUD range input.
    assert.equal(Math.round(CONSTELLATION_ZOOM_MIN * 100), 40);
    assert.equal(Math.round(CONSTELLATION_ZOOM_MAX * 100), 160);

    // 100% → 150% around a 1000×1000 viewport's centre keeps that point fixed
    // and lands exactly halfway out: pan = 500 - 750 = -250.
    const zoomed = constellationScaleAround({ scale: 1, panX: 0, panY: 0 }, 1.5, 500, 500);
    assert.equal(zoomed.scale, 1.5);
    assert.equal(zoomed.panX, -250);
    assert.equal(zoomed.panY, -250);

    // The anchor point stays over the same stage coordinate after zooming.
    const stageBefore = (500 - 0) / 1;
    const stageAfter = (500 - zoomed.panX) / zoomed.scale;
    assert.equal(stageAfter, stageBefore);

    // Zooming back out to 40% restores the original pan around the same anchor.
    const out = constellationScaleAround(zoomed, 0.4, 500, 500);
    assert.equal(out.scale, 0.4);
    assert.equal(out.panX, 300);
    assert.equal(out.panY, 300);

    // Out-of-range slider values clamp to the visible handle limits.
    assert.equal(constellationScaleAround({ scale: 1, panX: 0, panY: 0 }, 9, 0, 0).scale, CONSTELLATION_ZOOM_MAX);
    assert.equal(constellationScaleAround({ scale: 1, panX: 0, panY: 0 }, 0.01, 0, 0).scale, CONSTELLATION_ZOOM_MIN);

    // A pan offset is preserved proportionally (no top-left drift).
    const panned = constellationScaleAround({ scale: 2, panX: 100, panY: -40 }, 1, 500, 500);
    assert.equal(panned.scale, 1);
    assert.equal(panned.panX, 300);
    assert.equal(panned.panY, 230);
});

test('measures encoded image payload bytes for the 180KB guard', () => {
    assert.equal(constellationDataUrlBytes('data:image/png;base64,aGVsbG8='), 8);
    assert.equal(constellationDataUrlBytes('data:image/jpeg;base64,aGVsbG8gd29ybGQ='), 16);
    assert.equal(constellationDataUrlBytes(''), 0);
    assert.equal(constellationDataUrlBytes(null), 0);
});

test('resolves the ✕ return tab and defaults to the chronicle deck', () => {
    // The router's real id is `chronicles`; the planning name is accepted too.
    assert.equal(CONSTELLATION_DEFAULT_TAB, 'chronicles');
    assert.equal(constellationNormalizeTabId('chronicle'), 'chronicles');
    assert.equal(constellationNormalizeTabId('Chronicles'), 'chronicles');
    assert.equal(constellationNormalizeTabId('sanctuary'), 'sanctuary');
    assert.equal(constellationNormalizeTabId('horizon'), 'horizon');
    assert.equal(constellationNormalizeTabId('forge'), 'forge');
    // Constellation itself is never a valid destination.
    assert.equal(constellationNormalizeTabId('constellation'), null);
    assert.equal(constellationNormalizeTabId(''), null);
    assert.equal(constellationNormalizeTabId(null), null);
    assert.equal(constellationNormalizeTabId('nonsense'), null);
});

test('node circles always win the magnetic drop, including a T1 root at (0, 0)', () => {
    // A single T1 root sits dead-centre; a T4 leaf orbits further out.
    const centers = new Map([
        ['t1_root', { x: 0, y: 0 }],
        ['t4_leaf', { x: 200, y: 0 }]
    ]);

    // Dropping exactly on the origin must resolve to the T1 root, never "detach".
    const onRoot = constellationResolveDropTarget({ x: 0, y: 0 }, centers, new Set(['source']));
    assert.equal(onRoot.nodeId, 't1_root');
    assert.equal(onRoot.distance, 0);

    // Nearest valid circle wins when two are in range.
    const nearest = constellationResolveDropTarget({ x: 195, y: 0 }, centers, new Set(['source']));
    assert.equal(nearest.nodeId, 't4_leaf');

    // Self + descendants are never targets.
    const blocked = constellationResolveDropTarget({ x: 0, y: 0 }, centers, new Set(['t1_root']));
    assert.equal(blocked.nodeId, null);

    // Outside the snap radius nothing is targeted, so the detach dock can arm.
    const far = constellationResolveDropTarget({ x: 0, y: 400 }, centers, new Set());
    assert.equal(far.nodeId, null);
    assert.equal(far.distance, Infinity);

    // Plain objects work too (no Map required) and a missing point is safe.
    assert.equal(constellationResolveDropTarget({ x: 4, y: 4 }, { t1_root: { x: 0, y: 0 } }, []).nodeId, 't1_root');
    assert.equal(constellationResolveDropTarget(null, centers, []).nodeId, null);
    assert.equal(constellationResolveDropTarget({ x: 0, y: 0 }, null, []).nodeId, null);
    // The default radius is the exported magnetic snap radius.
    assert.equal(
        constellationResolveDropTarget({ x: CONSTELLATION_TARGET_RADIUS, y: 0 }, centers, new Set()).nodeId,
        't1_root'
    );
});

test('a deeper branch dropped on a T1 root adopts that root, never its parent', () => {
    const nodes = [
        node('t1_root'),
        node('t2', 't1_root'),
        node('t3', 't2'),
        node('t4', 't3'),
        node('other_root', null),
        node('other_child', 'other_root')
    ];

    // T3 → T1 root: the new parent is the target node itself, not its (null) parent.
    const depthFix = constellationPlanReparent(nodes, 't3', 't1_root');
    assert.equal(depthFix.valid, true);
    assert.equal(depthFix.parentId, 't1_root');
    assert.notEqual(depthFix.parentId, nodes.find(entry => entry.id === 't1_root').parentId);
    assert.equal(depthFix.changed, true);

    // T4 → a node with its own parent keeps the exact target id.
    const nestedFix = constellationPlanReparent(nodes, 't4', 'other_child');
    assert.equal(nestedFix.valid, true);
    assert.equal(nestedFix.parentId, 'other_child');
    assert.notEqual(nestedFix.parentId, 'other_root');

    // Dropping onto a descendant is still refused, so no loops can form.
    assert.equal(constellationPlanReparent(nodes, 't2', 't4').valid, false);
});


// ---------------------------------------------------------------------------
// ESC NAVIGATION — layered dismissal inside the map vs. leaving the map
// ---------------------------------------------------------------------------

/** Minimal DOM + router stub so the Esc handlers can run headless. */
function constellationDomHarness() {
    const exits = [];
    const previous = { document: global.document, $: global.$, switchTab: global.switchTab };
    const element = hidden => ({
        classList: {
            contains: name => Boolean(hidden) && name === 'hidden',
            add() {},
            remove() {},
            toggle() {}
        },
        style: {},
        setAttribute() {},
        removeAttribute() {},
        addEventListener() {},
        appendChild() {},
        querySelector: () => null,
        querySelectorAll: () => []
    });
    const body = { tagName: 'BODY' };
    const view = element(false); // the full-bleed canvas is open
    const doc = {
        body,
        activeElement: body,
        getElementById: () => null,
        querySelector: () => null,
        addEventListener() {},
        fonts: null
    };
    global.document = doc;
    global.$ = id => (id === 'view-constellation' ? view : element(true));
    global.switchTab = tab => { exits.push(tab); };
    return {
        exits,
        document: doc,
        view,
        restore() {
            global.document = previous.document;
            global.$ = previous.$;
            global.switchTab = previous.switchTab;
        }
    };
}

function escapeEvent(target) {
    const event = {
        key: 'Escape',
        target,
        defaultPrevented: false,
        prevented: 0,
        stopped: 0,
        preventDefault() { event.prevented += 1; event.defaultPrevented = true; },
        stopPropagation() { event.stopped += 1; }
    };
    return event;
}

/** Clears every layered sub-state the Esc handlers inspect. */
function resetConstellationLayers() {
    constellationState.editDraft = null;
    constellationState.focusModeId = null;
    constellationState.selectedNodeId = null;
    constellationState.reparent = null;
    constellationState.hold = null;
    constellationState.promptResolver = null;
    constellationState.confirmResolver = null;
}

test('Esc on the bare Constellation canvas exits to the tab that opened it', () => {
    const harness = constellationDomHarness();
    try {
        resetConstellationLayers();
        const event = escapeEvent(harness.document.body);

        _constellationOnWindowKeyDown(event);

        assert.equal(event.prevented, 1, 'the exit key is claimed');
        assert.deepEqual(harness.exits, [CONSTELLATION_DEFAULT_TAB]);
        assert.notEqual(harness.exits[0], 'constellation', 'never re-enters the map');
    } finally {
        resetConstellationLayers();
        harness.restore();
    }
});

test('Esc typed in a Constellation field never exits the map', () => {
    const harness = constellationDomHarness();
    try {
        resetConstellationLayers();
        const input = { tagName: 'INPUT', type: 'text', isContentEditable: false, closest: () => null };
        harness.document.activeElement = input;
        const event = escapeEvent(input);

        _constellationOnWindowKeyDown(event);

        assert.deepEqual(harness.exits, [], 'the keystroke belongs to the field');
        assert.equal(event.prevented, 0);
    } finally {
        resetConstellationLayers();
        harness.restore();
    }
});

test('the text-field guard covers inputs, textareas and contenteditable hosts', () => {
    const harness = constellationDomHarness();
    try {
        const check = node => {
            harness.document.activeElement = node;
            return _constellationEscapeFromTextField({ target: node });
        };
        assert.equal(check({ tagName: 'INPUT', type: 'text' }), true);
        assert.equal(check({ tagName: 'TEXTAREA' }), true);
        assert.equal(check({ tagName: 'DIV', isContentEditable: true }), true);
        assert.equal(check({ tagName: 'SPAN', isContentEditable: false, closest: sel => (sel === '[contenteditable]' ? {} : null) }), true);
        assert.equal(check({ tagName: 'INPUT', type: 'checkbox' }), false);
        assert.equal(check({ tagName: 'BUTTON' }), false);
        assert.equal(check(harness.document.body), false);
    } finally {
        harness.restore();
    }
});

test('Esc inside the node editor closes only the form and keeps the map open', () => {
    const harness = constellationDomHarness();
    try {
        resetConstellationLayers();
        const titleInput = { tagName: 'INPUT', type: 'text', isContentEditable: false, closest: () => null };
        harness.document.activeElement = titleInput;
        constellationState.editDraft = { title: 'Draft', checklist: [] };
        constellationState.selectedNodeId = 'node_1';
        const event = escapeEvent(titleInput);

        _constellationOnWindowKeyDown(event);

        assert.equal(constellationState.editDraft, null, 'the draft is discarded');
        assert.deepEqual(harness.exits, [], 'the canvas stays open');
        assert.equal(event.stopped, 1);
    } finally {
        resetConstellationLayers();
        harness.restore();
    }
});

test('a layer consumed by the document handler stops the Escape before the exit path', () => {
    const harness = constellationDomHarness();
    try {
        resetConstellationLayers();
        constellationState.editDraft = { title: 'Draft', checklist: [] };
        constellationState.selectedNodeId = 'node_1';
        const event = escapeEvent(harness.document.body);

        _constellationOnKeyDown(event);

        assert.equal(constellationState.editDraft, null);
        assert.ok(event.stopped >= 1, 'stopPropagation keeps the window exit handler out of it');
        assert.deepEqual(harness.exits, []);
    } finally {
        resetConstellationLayers();
        harness.restore();
    }
});

test('the Esc exit handler ignores other keys and a closed map', () => {
    const harness = constellationDomHarness();
    try {
        resetConstellationLayers();
        _constellationOnWindowKeyDown({ key: 'Enter', target: harness.document.body });
        assert.deepEqual(harness.exits, []);

        // Hide the canvas: nothing may be exited.
        global.$ = () => ({ classList: { contains: () => true, add() {}, remove() {}, toggle() {} } });
        _constellationOnWindowKeyDown(escapeEvent(harness.document.body));
        assert.deepEqual(harness.exits, []);
    } finally {
        resetConstellationLayers();
        harness.restore();
    }
});

