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
    constellationEdgePath,
    constellationBuildEdges,
    constellationCollectDescendantIds,
    constellationPlanNodeDelete,
    constellationPlanDomainDelete,
    constellationNodeMatches,
    constellationDataUrlBytes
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

test('layout places roots on tier 1 and children below their parent', () => {
    const nodes = [node('root'), node('a', 'root'), node('b', 'root'), node('a1', 'a')];
    const layout = constellationComputeLayout(nodes);

    assert.equal(layout.positions.size, 4);
    const root = layout.positions.get('root');
    const a = layout.positions.get('a');
    const b = layout.positions.get('b');
    const a1 = layout.positions.get('a1');

    assert.equal(root.tier, 0);
    assert.equal(a.tier, 1);
    assert.equal(b.tier, 1);
    assert.equal(a1.tier, 2);
    assert.ok(a.y > root.y, 'child sits below the parent');
    assert.ok(a1.y > a.y, 'grandchild sits below the child');
    assert.ok(a.x + layout.cardWidth <= b.x, 'sibling subtrees never overlap');
    assert.ok(layout.width >= layout.cardWidth * 2, 'two child subtrees widen the canvas');
});

test('layout degrades gracefully for orphans and cycles', () => {
    const nodes = [node('root'), node('orphan', 'missing_parent'), node('x', 'y'), node('y', 'x')];
    const layout = constellationComputeLayout(nodes);

    assert.equal(layout.positions.size, 4);
    assert.ok(layout.positions.has('orphan'));
    assert.ok(layout.positions.has('x'));
    assert.ok(layout.positions.has('y'));
    layout.positions.forEach(position => {
        assert.ok(Number.isFinite(position.x));
        assert.ok(Number.isFinite(position.y));
    });
});

test('builds smooth cubic bezier connectors with keystone stage metadata', () => {
    const nodes = [node('root', null, { stage: 4 }), node('child', 'root', { stage: 2 })];
    const layout = constellationComputeLayout(nodes);
    const edges = constellationBuildEdges(nodes, layout);

    assert.equal(edges.length, 1);
    assert.equal(edges[0].parentId, 'root');
    assert.equal(edges[0].childId, 'child');
    assert.equal(edges[0].parentStage, 4);
    assert.match(edges[0].path, /^M .+ C .+, .+, .+$/);

    const direct = constellationEdgePath({ x: 10, y: 20 }, { x: 10, y: 120 });
    assert.equal(direct, 'M 10 20 C 10 70, 10 70, 10 120');

    // Both control points share the vertical midpoint, so the curve leaves the
    // parent's bottom-center and enters the child's top-center perpendicularly.
    const branched = constellationEdgePath({ x: 100, y: 0 }, { x: 40, y: 200 });
    assert.equal(branched, 'M 100 0 C 100 100, 40 100, 40 200');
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

