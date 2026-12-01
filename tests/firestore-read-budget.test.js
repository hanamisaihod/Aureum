// ============================================================================
// AUREUM — Firestore Read Architecture Regression Tests
// ============================================================================
// The startup read spike came from re-subscribing unbounded `logs` queries (and
// duplicate listeners) on every settings snapshot. These tests pin the fix:
//   * at most ONE listener per collection / document, however many modules ask
//   * re-entrant `ensure*()` calls never stack listeners
//   * the session read counter warns once above the budget
// ============================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');

function createStoreContext() {
    const attached = [];
    const timers = [];
    const logs = [];

    const db = {
        collection(name) {
            return {
                onSnapshot(cb, errCb) {
                    const handle = { key: name, cb, errCb };
                    attached.push(handle);
                    return () => {
                        const index = attached.indexOf(handle);
                        if (index !== -1) attached.splice(index, 1);
                    };
                },
                doc(id) {
                    return {
                        onSnapshot(cb, errCb) {
                            const handle = { key: `${name}/${id}`, cb, errCb };
                            attached.push(handle);
                            return () => {
                                const index = attached.indexOf(handle);
                                if (index !== -1) attached.splice(index, 1);
                            };
                        }
                    };
                },
                where() {
                    return { onSnapshot() { return () => {}; } };
                }
            };
        }
    };

    const sandbox = {
        console: {
            info: (...args) => logs.push({ level: 'info', args }),
            warn: (...args) => logs.push({ level: 'warn', args }),
            error() {},
            log() {}
        },
        setTimeout: fn => { timers.push(fn); return timers.length; },
        clearTimeout: () => {},
        window: {},
        db,
        viewedUser: 'North',
        duoPresenceData: {
            North: { settings: {}, hoursToday: 0, logs: [] },
            Cream: { settings: {}, hoursToday: 0, logs: [] }
        },
        globalAllLogsCache: [],
        currentRawLogsCache: [],
        currentTodayHoursLogged: 0,
        getLogDate: log => {
            if (!log || !log.timestamp) return new Date();
            return log.timestamp instanceof Date ? log.timestamp : new Date(log.timestamp);
        }
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(
        fs.readFileSync(path.join(ROOT, 'js', 'firestore.js'), 'utf8'),
        sandbox,
        { filename: 'firestore.js' }
    );

    return {
        sandbox,
        attached,
        logs,
        // `const` declarations live in the script's lexical scope, so the store
        // is reached through the window mirror js/firestore.js installs.
        store: sandbox.window.AureumStore,
        /** Fires the listener currently attached for a key. */
        emit(key, payload) {
            const handle = attached.find(entry => entry.key === key);
            assert.ok(handle, `no listener attached for ${key}`);
            handle.cb(payload);
        },
        countByKey(key) {
            return attached.filter(entry => entry.key === key).length;
        },
        flushTimers() {
            while (timers.length) timers.shift()();
        }
    };
}

function docsSnapshot(docs, fromCache) {
    return {
        size: docs.length,
        empty: docs.length === 0,
        metadata: { fromCache: !!fromCache, hasPendingWrites: false },
        forEach(cb) {
            docs.forEach((data, index) => cb({ id: data.id || `doc_${index}`, data: () => data }));
        }
    };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('the whole app shares ONE logs listener, however often it is requested', async () => {
    const ctx = createStoreContext();

    for (let i = 0; i < 25; i++) ctx.store.ensureLogs();
    await settle();

    assert.equal(ctx.countByKey('logs'), 1, 'a second logs listener would re-read the entire history');
});

test('re-entrant attach calls unsubscribe the previous logs listener first', async () => {
    const ctx = createStoreContext();

    await ctx.store.ensureLogs();
    await settle();
    const store = ctx.store;
    store._attachLogs();
    store._attachLogs();

    assert.equal(ctx.countByKey('logs'), 1);
});

test('both partners plus the realtime surface share ONE listener per settings document', async () => {
    const ctx = createStoreContext();
    const store = ctx.store;

    store.onSettings('North', 'app:duo-North', () => {});
    store.onSettings('North', 'app:realtime', () => {});
    store.onSettings('North', 'pomodoro:spectator', () => {});
    store.onSettings('Cream', 'app:duo-Cream', () => {});
    await settle();

    assert.equal(ctx.countByKey('settings/North'), 1);
    assert.equal(ctx.countByKey('settings/Cream'), 1);
});

test('a consumer registered twice replaces itself instead of adding a listener', async () => {
    const ctx = createStoreContext();
    const store = ctx.store;

    store.onSettings('North', 'app:realtime', () => {});
    store.onSettings('North', 'app:realtime', () => {});
    store.onSettings('North', 'app:realtime', () => {});
    await settle();

    assert.equal(ctx.countByKey('settings/North'), 1);
});

test('the guild ticker and the payoff receipt share ONE activity_feed listener', async () => {
    const ctx = createStoreContext();
    const store = ctx.store;

    store.onActivityFeed('ledger:guild-feed', () => {});
    store.onActivityFeed('receipt:settlements', () => {});
    await settle();

    assert.equal(ctx.countByKey('activity_feed/latest'), 1);
});

test('one logs snapshot feeds every consumer and publishes the shared caches', async () => {
    const ctx = createStoreContext();
    const store = ctx.store;
    const seen = { global: 0, user: 0 };

    store.onLogs('app:global-logs', () => { seen.global += 1; });
    store.onLogs('app:user-data', () => { seen.user += 1; });
    await store.ensureLogs();
    await settle();

    const today = new Date();
    ctx.emit('logs', docsSnapshot([
        { id: 'n1', user: 'North', type: 'work', hours: 2, points: 6, timestamp: today },
        { id: 'c1', user: 'Cream', type: 'chore', hours: 1.5, timestamp: today },
        { id: 'n2', user: 'North', type: 'diary', text: 'hi', timestamp: today }
    ]));

    assert.deepEqual(seen, { global: 1, user: 1 });
    assert.equal(ctx.sandbox.globalAllLogsCache.length, 3);
    assert.equal(ctx.sandbox.duoPresenceData.North.logs.length, 2);
    assert.equal(ctx.sandbox.duoPresenceData.Cream.logs.length, 1);
    assert.equal(ctx.sandbox.currentRawLogsCache.length, 2, 'viewed-user slice is derived, never queried');
    assert.equal(ctx.sandbox.duoPresenceData.North.hoursToday, 2);
});

test('switching the viewed user re-slices the cache without touching Firestore', async () => {
    const ctx = createStoreContext();
    const store = ctx.store;
    await store.ensureLogs();
    await settle();
    ctx.emit('logs', docsSnapshot([
        { id: 'n1', user: 'North', type: 'work', hours: 1, timestamp: new Date() },
        { id: 'c1', user: 'Cream', type: 'work', hours: 3, timestamp: new Date() }
    ]));

    const attachesBefore = ctx.attached.length;
    ctx.sandbox.viewedUser = 'Cream';
    store.refreshUserSlices();

    assert.equal(ctx.sandbox.currentRawLogsCache.length, 1);
    assert.equal(ctx.sandbox.currentTodayHoursLogged, 3);
    assert.equal(ctx.attached.length, attachesBefore, 'a user switch must not attach anything');
});

test('the session read counter warns exactly once above the 2,000-doc budget', async () => {
    const ctx = createStoreContext();
    const store = ctx.store;
    await store.ensureLogs();
    await settle();

    const makeLogs = count => Array.from({ length: count }, (_, i) => ({
        id: `log_${i}`, user: 'North', type: 'work', hours: 1, timestamp: new Date()
    }));

    ctx.emit('logs', docsSnapshot(makeLogs(1200)));
    assert.equal(ctx.sandbox.window.AureumFirestoreStats.docsRead, 1200);
    assert.equal(ctx.logs.filter(entry => entry.level === 'warn').length, 0);

    ctx.emit('logs', docsSnapshot(makeLogs(1200)));
    assert.equal(ctx.logs.filter(entry => entry.level === 'warn').length, 1,
        'the budget warning is emitted once per session');

    ctx.emit('logs', docsSnapshot(makeLogs(1200)));
    assert.equal(ctx.logs.filter(entry => entry.level === 'warn').length, 1);
    assert.equal(ctx.sandbox.window.AureumFirestoreStats.docsRead, 3600);

    ctx.flushTimers();
    const summary = ctx.logs.find(entry => entry.level === 'info'
        && String(entry.args[0]).includes('[Aureum Firestore] Total docs read this session: 3600'));
    assert.ok(summary, 'a single clean summary line is logged for the session');
});

test('cache-served documents are not billed as reads (persistent cache reload)', async () => {
    const ctx = createStoreContext();
    const store = ctx.store;
    await store.ensureLogs();
    await settle();

    const docs = [{ id: 'a', user: 'North', type: 'work', hours: 1, timestamp: new Date() }];
    ctx.emit('logs', docsSnapshot(docs, true));
    assert.equal(ctx.sandbox.window.AureumFirestoreStats.docsRead, 0, 'IndexedDB replay costs no reads');
    assert.equal(ctx.sandbox.window.AureumFirestoreStats.cachedDocs, 1);

    ctx.emit('logs', docsSnapshot(docs, false));
    assert.equal(ctx.sandbox.window.AureumFirestoreStats.docsRead, 1, 'only the server echo is billed');
    assert.equal(ctx.sandbox.currentRawLogsCache.length, 1);
});

test('teardown drops every listener so sign-out leaves nothing streaming', async () => {
    const ctx = createStoreContext();
    const store = ctx.store;

    store.onSettings('North', 'app:duo-North', () => {});
    store.onActivityFeed('ledger:guild-feed', () => {});
    await store.ensureLogs();
    await settle();
    assert.ok(ctx.attached.length >= 3);

    store.teardownSession();
    assert.equal(ctx.attached.length, 0);
});

test('no feature module opens its own logs query any more', () => {
    const offenders = [];
    ['js/app.js', 'js/ledger.js', 'js/pomodoro.js', 'js/receipt.js',
        'js/journal.js', 'js/charts.js', 'js/quickLog.js'].forEach(file => {
        const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
        if (/collection\(\s*['"]logs['"]\s*\)[\s\S]{0,40}(onSnapshot|where\()/.test(source)) {
            offenders.push(file);
        }
    });
    assert.deepEqual(offenders, [], 'only js/firestore.js may listen to the logs collection');

    const appSource = fs.readFileSync(path.join(ROOT, 'js', 'app.js'), 'utf8');
    assert.equal((appSource.match(/onSnapshot/g) || []).length, 0,
        'app.js must render from the shared store, never subscribe');

    const pomodoroSource = fs.readFileSync(path.join(ROOT, 'js', 'pomodoro.js'), 'utf8');
    assert.equal((pomodoroSource.match(/onSnapshot/g) || []).length, 0,
        'the Pomodoro spectator must ride the shared settings listener');

    const receiptSource = fs.readFileSync(path.join(ROOT, 'js', 'receipt.js'), 'utf8');
    assert.equal((receiptSource.match(/\.onSnapshot\s*\(/g) || []).length, 0,
        'receipt.js must ride the shared activity_feed listener, never open its own');

    const ledgerSource = fs.readFileSync(path.join(ROOT, 'js', 'ledger.js'), 'utf8');
    assert.equal((ledgerSource.match(/\.onSnapshot\s*\(/g) || []).length, 0,
        'ledger.js must ride the shared activity_feed listener, never open its own');

    // Nothing but js/firestore.js may stream activity_feed: one raw listener in a
    // feature module would double the ticker/receipt reads and could race them.
    ['js/app.js', 'js/ledger.js', 'js/receipt.js', 'js/pomodoro.js', 'js/constellation.js',
        'js/settings.js', 'js/journal.js', 'js/charts.js', 'js/quickLog.js'].forEach(file => {
        const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
        assert.ok(
            !/collection\(\s*['"]activity_feed['"]\s*\)\s*\.doc\([^)]*\)\s*\.onSnapshot/.test(source),
            `${file} must route activity_feed through AureumStore only`
        );
    });
});

test('index.html loads the store before every module that consumes it', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    const storeIndex = html.indexOf('js/firestore.js');
    assert.notEqual(storeIndex, -1, 'js/firestore.js must be loaded');

    ['js/app.js', 'js/ledger.js', 'js/receipt.js', 'js/pomodoro.js', 'js/constellation.js'].forEach(file => {
        const index = html.indexOf(file);
        assert.ok(index > storeIndex, `${file} must load after js/firestore.js`);
    });
});
