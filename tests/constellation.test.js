// ============================================================================
// AUREUM — Constellation Skill Map Unit Tests
// Run with: npm test
// ============================================================================

const test = require('node:test');
const assert = require('node:assert/strict');

const {
    constellationNormalizeStage,
    constellationStageMeta,
    constellationMonogram,
    constellationNormalizeDomain,
    constellationNormalizeNode,
    constellationComputeStats,
    constellationComputeLayout,
    constellationEdgeLine,
    constellationBuildEdges,
    constellationCollectDescendantIds,
    constellationGetDescendantIds,
    constellationParentCandidates,
    constellationPulseSpecs,
    constellationPlanNodeDelete,
    constellationPlanDomainDelete,
    constellationNodeMatches,
    constellationDataUrlBytes,
    CONSTELLATION_RING_BASE,
    CONSTELLATION_RING_GAP,
    CONSTELLATION_CORE_RADIUS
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

test('builds deterministic 2-letter monograms', () => {
    assert.equal(constellationMonogram('Values before rendering'), 'VB');
    assert.equal(constellationMonogram('Engineering'), 'EN');
    assert.equal(constellationMonogram('  '), '✦');
    assert.equal(constellationMonogram('A'), 'A');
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
});

test('measures encoded image payload bytes for the 180KB guard', () => {
    assert.equal(constellationDataUrlBytes('data:image/png;base64,aGVsbG8='), 8);
    assert.equal(constellationDataUrlBytes('data:image/jpeg;base64,aGVsbG8gd29ybGQ='), 16);
    assert.equal(constellationDataUrlBytes(''), 0);
    assert.equal(constellationDataUrlBytes(null), 0);
});

