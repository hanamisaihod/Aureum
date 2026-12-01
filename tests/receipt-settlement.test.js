// ============================================================================
// AUREUM — Payoff Receipt Settlement (Paid Toggle) Tests
// ============================================================================
// Covers the shared per-month settlement map (`activity_feed/latest` →
// `receiptSettlements.<YYYY-MM>`), the footer paid switch + `PAID ✓` stamp, the
// dropdown ✓ markers, the single-fire click guard, the optimistic overlay that
// outlives stale snapshots, the reversal path, and the refined early-month
// default rule.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const choreMultiplier = require('../js/choreMultiplier.js');
const thermostat = require('../js/thermostat.js');

// Where the toggle persists to (see the settlement block in js/receipt.js).
const SETTLEMENT_COLLECTION = 'activity_feed';
const SETTLEMENT_DOC = 'latest';
const SETTLEMENT_FIELD = 'receiptSettlements';

function makeClassList() {
    const set = new Set();
    return {
        add(...names) { names.forEach(n => set.add(n)); },
        remove(...names) { names.forEach(n => set.delete(n)); },
        contains: name => set.has(name),
        values: () => [...set],
        toggle(name, on) {
            const want = on === undefined ? !set.has(name) : !!on;
            if (want) set.add(name); else set.delete(name);
            return want;
        }
    };
}

function makeElement(id) {
    return {
        id,
        innerHTML: '',
        innerText: '',
        value: '',
        disabled: false,
        title: '',
        attrs: {},
        classList: makeClassList(),
        setAttribute(name, value) { this.attrs[name] = String(value); },
        getAttribute(name) { return this.attrs[name]; }
    };
}

function createContext() {
    const elements = {};
    const writes = [];
    const listeners = [];
    const consoleErrors = [];
    const toasts = [];
    let chimeCount = 0;
    let failWrites = false;
    let holdWrites = false;
    let heldWriteResolvers = [];

    const docApi = (collection, id) => ({
        id,
        set(payload, opts) {
            if (failWrites) return Promise.reject(new Error('Missing or insufficient permissions.'));
            writes.push({ collection, id, payload, opts: opts || null });
            if (holdWrites) return new Promise(resolve => heldWriteResolvers.push(resolve));
            return Promise.resolve();
        },
        delete() { return Promise.resolve(); },
        onSnapshot(cb, errCb) {
            listeners.push({ collection, doc: id, cb, errCb });
            return () => {};
        }
    });

    const sandbox = {
        console: {
            error: (...args) => { consoleErrors.push(args); },
            warn() {},
            log() {}
        },
        document: {
            title: 'AUREUM — The Aureate Standard',
            addEventListener() {},
            querySelectorAll() { return []; },
            getElementById(id) { return elements[id] || null; },
            readyState: 'complete'
        },
        localStorage: { getItem() { return null; }, setItem() {} },
        window: {},
        $: id => elements[id] || null,
        audioMuted: false,
        loggedInUser: 'North',
        viewedUser: 'North',
        userSettings: { monthlyCash: 8000, weeklyHours: 10, maxBonusCapPct: 125, dailySoftCap: 4 },
        duoPresenceData: { North: { logs: [] }, Cream: { logs: [] } },
        currentRawLogsCache: [],
        globalAllLogsCache: [],
        currentTodayHoursLogged: 0,
        spectatorSettings: null,
        getLogDate: log => {
            if (!log || !log.timestamp) return new Date();
            return log.timestamp instanceof Date ? log.timestamp : new Date(log.timestamp);
        },
        formatHours: value => {
            const num = parseFloat(value) || 0;
            const rounded = Math.round(num * 100) / 100;
            return (rounded % 1 === 0) ? rounded.toFixed(1) : rounded.toString();
        },
        escapeHtml: value => String(value ?? ''),
        getUserRole: () => 'illustrator',
        getUserDisplayName: key => key || 'North',
        calculateChoreMultiplier: choreMultiplier.calculateChoreMultiplier,
        calculateMonthlyAllowanceBreakdown: choreMultiplier.calculateMonthlyAllowanceBreakdown,
        sumMonthlyChoreHours: choreMultiplier.sumMonthlyChoreHours,
        computeDuoMonthlyAllowance: choreMultiplier.computeDuoMonthlyAllowance,
        computeHabitThermostat: thermostat.computeHabitThermostat,
        getThermostatBadgeClasses: thermostat.getThermostatBadgeClasses,
        playTone() {},
        playReceiptSettleChime() { chimeCount += 1; },
        showToast(payload) { toasts.push(payload); },
        db: {
            collection(name) {
                return {
                    add() { return Promise.resolve(); },
                    doc(id) { return docApi(name, id); },
                    onSnapshot(cb, errCb) {
                        listeners.push({ collection: name, cb, errCb });
                        return () => {};
                    }
                };
            }
        },
        firebase: { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } }
    };

    // js/firestore.js is the ONLY module allowed to stream activity_feed, so the
    // receipt registers as a consumer on the shared store (see
    // initReceiptSettlementsListener). This double stands in for that store and
    // adapts the raw document snapshots the tests emit into the `(data, exists)`
    // pair AureumStore.onActivityFeed hands to its consumers.
    sandbox.AureumStore = {
        onActivityFeed(id, cb, errCb) {
            const entry = {
                id,
                collection: SETTLEMENT_COLLECTION,
                doc: SETTLEMENT_DOC,
                cb(snapshot) {
                    const data = snapshot && typeof snapshot.data === 'function' ? snapshot.data() : null;
                    cb(data || null, !!data);
                },
                errCb
            };
            listeners.push(entry);
            return () => {
                const index = listeners.indexOf(entry);
                if (index !== -1) listeners.splice(index, 1);
            };
        }
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'receipt.js'), 'utf8');
    vm.runInContext(source, sandbox, { filename: 'receipt.js' });

    return {
        sandbox,
        elements,
        writes,
        listeners,
        consoleErrors,
        toasts,
        chimeCount: () => chimeCount,
        setFailWrites: value => { failWrites = !!value; },
        holdWrites: value => { holdWrites = !!value; },
        releaseWrites: () => {
            const pending = heldWriteResolvers;
            heldWriteResolvers = [];
            pending.forEach(resolve => resolve());
        }
    };
}

/** Registers every modal/chrome element the receipt touches at runtime. */
function seedElements(elements) {
    [
        'payoff-receipt-modal', 'payoff-receipt-sheet', 'payoff-receipt-body',
        'payoff-receipt-month-select', 'payoff-receipt-month-range',
        'payoff-receipt-prev', 'payoff-receipt-next',
        'payoff-receipt-due-badge', 'open-payoff-receipt-btn',
        'payoff-receipt-paid-toggle', 'payoff-receipt-paid-toggle-label',
        'payoff-receipt-paid-meta'
    ].forEach(id => { elements[id] = makeElement(id); });
    elements['payoff-receipt-paid-toggle-label'].innerText = 'Mark as Paid';
    elements['payoff-receipt-paid-meta'].innerText = 'Unsettled';
    return elements;
}

function makeLog(type, user, hours, points, date) {
    return { type, user, hours, points, timestamp: date };
}

function localDateLabel(iso) {
    const d = new Date(iso);
    const abbr = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${abbr[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** The shared document snapshot the listener receives. */
function settlementDocSnapshot(months) {
    return { data: () => (months ? { [SETTLEMENT_FIELD]: months } : undefined) };
}

/** `{ key, record }` for a settlement write, read back from its month map. */
function settlementWrite(write) {
    const fields = Object.keys(write.payload);
    assert.deepEqual(fields, [SETTLEMENT_FIELD], 'the write targets the settlement map');
    const months = write.payload[SETTLEMENT_FIELD];
    assert.ok(months && typeof months === 'object', 'the month map is nested under the field');
    const keys = Object.keys(months);
    assert.equal(keys.length, 1, 'one month per write');
    return { key: keys[0], record: months[keys[0]] };
}

function monthKeyOf(zeroBasedMonth) {
    return `2026-${String(zeroBasedMonth + 1).padStart(2, '0')}`;
}

function seedNovember(context) {
    context.sandbox.globalAllLogsCache = [
        makeLog('work', 'North', 4, 12, vm.runInContext('new Date(2026, 10, 4, 12)', context.sandbox)),
        makeLog('chore', 'North', 6, undefined, vm.runInContext('new Date(2026, 10, 9, 12)', context.sandbox))
    ];
    vm.runInContext('payoffReceiptYear = 2026; payoffReceiptMonth = 10; renderPayoffReceipt();', context.sandbox);
}

test('settlement keys are one-based, zero-padded YYYY-MM for every month', () => {
    const { sandbox } = createContext();
    assert.equal(vm.runInContext('_receiptSettlementKey(2026, 10)', sandbox), '2026-11');
    assert.equal(vm.runInContext('_receiptSettlementKey(2026, 0)', sandbox), '2026-01');
    assert.equal(vm.runInContext('_receiptSettlementKey(2026, 11)', sandbox), '2026-12');

    const parsed = vm.runInContext("JSON.stringify(_receiptParseSettlementKey('2026-11'))", sandbox);
    assert.deepEqual(JSON.parse(parsed), { year: 2026, month: 10 });
    assert.equal(vm.runInContext("_receiptParseSettlementKey('nope')", sandbox), null);

    // The switcher, the cache/listener map, and the write all share one key.
    for (let m = 0; m < 12; m++) {
        const key = vm.runInContext(`_receiptMonthKey(2026, ${m})`, sandbox);
        assert.equal(key, monthKeyOf(m));
        assert.equal(vm.runInContext(`_receiptPeriodKey(2026, ${m})`, sandbox), key);
        assert.equal(vm.runInContext(`_receiptSettlementKey(2026, ${m})`, sandbox), key);
    }
});

test('the paid switch writes one month field on the shared document', async () => {
    const context = createContext();
    const { sandbox, elements, writes } = context;
    seedElements(elements);
    seedNovember(context);

    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.equal(elements['payoff-receipt-paid-toggle-label'].innerText, 'Mark as Paid');
    assert.equal(elements['payoff-receipt-paid-meta'].innerText, 'Unsettled');
    assert.equal(context.chimeCount(), 0);

    await vm.runInContext('setPayoffReceiptPaid(true)', sandbox);

    // Same root hierarchy the app already reads and writes (activity_feed).
    assert.equal(writes.length, 1);
    assert.equal(writes[0].collection, SETTLEMENT_COLLECTION);
    assert.equal(writes[0].id, SETTLEMENT_DOC);
    assert.deepEqual(writes[0].opts, { merge: true });

    const { key, record } = settlementWrite(writes[0]);
    assert.equal(key, '2026-11');
    assert.deepEqual(Object.keys(record).sort(), ['markedBy', 'paid', 'paidAt']);
    assert.equal(record.paid, true);
    assert.equal(record.markedBy, 'North');
    assert.match(record.paidAt, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
    assert.equal(key, vm.runInContext('_receiptSettlementKey(2026, 10)', sandbox));

    // Stamp, date, toggle state, settled accent, and the confirmation chime.
    assert.equal(context.chimeCount(), 1, 'the chime fires once when switching ON');
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    assert.ok(elements['payoff-receipt-paid-toggle'].classList.contains('is-paid'));
    assert.equal(elements['payoff-receipt-paid-toggle'].disabled, false);
    assert.equal(elements['payoff-receipt-paid-toggle-label'].innerText, 'Settled');
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes(localDateLabel(record.paidAt)));
    assert.ok(elements['payoff-receipt-sheet'].classList.contains('is-settled'));

    // The month dropdown marks the settled statement with the same key.
    assert.ok(elements['payoff-receipt-month-select'].innerHTML.includes('value="2026-11"'));
    assert.ok(elements['payoff-receipt-month-select'].innerHTML.includes('November 2026 ✓'));
    assert.ok(!elements['payoff-receipt-month-select'].innerHTML.includes('December 2026 ✓'));
});

test('reversing the toggle clears the record, stamp, and accent without a chime', async () => {
    const context = createContext();
    const { sandbox, elements, writes } = context;
    seedElements(elements);
    seedNovember(context);

    await vm.runInContext('setPayoffReceiptPaid(true)', sandbox);
    await vm.runInContext('setPayoffReceiptPaid(false)', sandbox);

    assert.equal(writes.length, 2);
    const off = settlementWrite(writes[1]);
    assert.equal(off.key, '2026-11');
    assert.equal(off.record.paid, false);
    assert.equal(off.record.paidAt, null);
    assert.equal(off.record.markedBy, 'North');

    assert.equal(context.chimeCount(), 1, 'undoing never replays the chime');
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.ok(!elements['payoff-receipt-paid-toggle'].classList.contains('is-paid'));
    assert.equal(elements['payoff-receipt-paid-toggle-label'].innerText, 'Mark as Paid');
    assert.equal(elements['payoff-receipt-paid-meta'].innerHTML, '');
    assert.equal(elements['payoff-receipt-paid-meta'].innerText, 'Unsettled');
    assert.ok(!elements['payoff-receipt-sheet'].classList.contains('is-settled'));
    assert.ok(!elements['payoff-receipt-month-select'].innerHTML.includes('November 2026 ✓'));
});

test('the snapshot listener shares settlement status across both partners', () => {
    const context = createContext();
    const { sandbox, elements, listeners } = context;
    seedElements(elements);
    vm.runInContext('initReceiptSettlementsListener()', sandbox);

    // One shared document in the permitted hierarchy, not a per-user field.
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0].id, 'receipt:settlements', 'the receipt rides AureumStore, not its own listener');
    assert.equal(listeners[0].collection, SETTLEMENT_COLLECTION);
    assert.equal(listeners[0].doc, SETTLEMENT_DOC);

    seedNovember(context);

    // Cream settles November; North's open receipt updates without a reload.
    listeners[0].cb(settlementDocSnapshot({
        '2026-11': { paid: true, paidAt: '2026-12-01T09:15:00.000Z', markedBy: 'Cream' }
    }));

    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes(localDateLabel('2026-12-01T09:15:00.000Z')));
    assert.ok(elements['payoff-receipt-sheet'].classList.contains('is-settled'));

    // Same record renders for the other partner (the modal is shared, not user-scoped).
    vm.runInContext("loggedInUser = 'Cream'; viewedUser = 'Cream'; renderPayoffReceipt();", sandbox);
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));

    // December 2026 has no record and must stay unpaid.
    vm.runInContext('payoffReceiptYear = 2026; payoffReceiptMonth = 11; renderPayoffReceipt();', sandbox);
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.equal(elements['payoff-receipt-paid-meta'].innerText, 'Unsettled');
    assert.ok(!elements['payoff-receipt-sheet'].classList.contains('is-settled'));
});

test('a blocked listener is reported in the console instead of failing silently', () => {
    const context = createContext();
    const { sandbox, elements, listeners, consoleErrors } = context;
    seedElements(elements);
    vm.runInContext('initReceiptSettlementsListener()', sandbox);
    listeners[0].errCb(new Error('Missing or insufficient permissions.'));
    assert.ok(
        consoleErrors.some(args => String(args[0]).includes('settlements unavailable')),
        'the failed read is surfaced'
    );
});

test('a failed write reverts the optimistic stamp and logs the rejection', async () => {
    const context = createContext();
    const { sandbox, elements, consoleErrors } = context;
    seedElements(elements);
    seedNovember(context);

    context.setFailWrites(true);
    await vm.runInContext('setPayoffReceiptPaid(true)', sandbox);

    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.equal(elements['payoff-receipt-paid-meta'].innerText, 'Unsettled');
    assert.ok(!elements['payoff-receipt-sheet'].classList.contains('is-settled'));
    assert.equal(elements['payoff-receipt-paid-toggle'].disabled, false, 'the switch stays usable');
    assert.equal(vm.runInContext('Object.keys(receiptSettlementsCache).length', sandbox), 0);
    assert.ok(
        consoleErrors.some(args => String(args[0]).includes('settlement write failed for 2026-11')),
        'the rejected write is surfaced'
    );
});

test('one click only ever flips the switch once', async () => {
    // Re-entry with the very same event object is ignored.
    const context = createContext();
    const { sandbox, elements } = context;
    seedElements(elements);
    seedNovember(context);

    sandbox.__click = { stopPropagation() {} };
    await vm.runInContext('togglePayoffReceiptPaid(__click)', sandbox);
    await vm.runInContext('togglePayoffReceiptPaid(__click)', sandbox);

    assert.equal(context.writes.length, 1, 'the same click never re-toggles');
    assert.equal(context.chimeCount(), 1);
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');

    // A duplicated dispatch of one physical click lands in the same tick: the
    // second call finds the first write still in flight and does nothing.
    const second = createContext();
    seedElements(second.elements);
    seedNovember(second);
    second.holdWrites(true);
    second.sandbox.__evtA = {};
    second.sandbox.__evtB = {};
    const inFlight = vm.runInContext('togglePayoffReceiptPaid(__evtA)', second.sandbox);
    vm.runInContext('togglePayoffReceiptPaid(__evtB)', second.sandbox);

    assert.equal(second.writes.length, 1, 'only one write per click');
    assert.equal(second.elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    second.releaseWrites();
    await inFlight;
});

test('an in-flight toggle is never overwritten by a stale snapshot', async () => {
    const context = createContext();
    const { sandbox, elements, listeners } = context;
    seedElements(elements);
    vm.runInContext('initReceiptSettlementsListener()', sandbox);
    seedNovember(context);

    context.holdWrites(true);
    const inFlight = vm.runInContext('setPayoffReceiptPaid(true)', sandbox);

    // The click paints instantly and the write is still saving...
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    assert.equal(elements['payoff-receipt-paid-toggle'].disabled, true);
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));

    // ...so a snapshot that has not seen the write cannot snap it back.
    listeners[0].cb(settlementDocSnapshot({}));
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));
    assert.ok(elements['payoff-receipt-month-select'].innerHTML.includes('November 2026 ✓'));

    context.releaseWrites();
    await inFlight;

    // Settled: the server snapshot is authoritative again.
    listeners[0].cb(settlementDocSnapshot({
        '2026-11': { paid: true, paidAt: '2026-12-01T07:30:00.000Z', markedBy: 'North' }
    }));
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    assert.equal(elements['payoff-receipt-paid-toggle'].disabled, false);
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes(localDateLabel('2026-12-01T07:30:00.000Z')));
});

test('the first-5-days default skips a settled previous month and opens the current one', () => {
    const { sandbox } = createContext();
    sandbox.globalAllLogsCache = [
        makeLog('work', 'North', 4, 12, vm.runInContext('new Date(2026, 10, 12, 12)', sandbox))
    ];

    const unpaid = vm.runInContext('resolvePayoffReceiptDefaultPeriod(new Date(2026, 11, 2, 9))', sandbox);
    assert.equal(unpaid.month, 10, 'unsettled November is offered first');

    vm.runInContext("receiptSettlementsCache = { '2026-11': { paid: true, paidAt: '2026-12-01T08:00:00.000Z', markedBy: 'Cream' } }", sandbox);
    for (const day of [1, 3, 5]) {
        const settled = vm.runInContext(`resolvePayoffReceiptDefaultPeriod(new Date(2026, 11, ${day}, 9))`, sandbox);
        assert.equal(settled.year, 2026);
        assert.equal(settled.month, 11, `day ${day} defaults to December once November is paid`);
    }

    // A settled month with deleted logs stays reachable in the switcher.
    sandbox.globalAllLogsCache = [];
    const options = vm.runInContext('getPayoffReceiptMonthOptions(new Date(2026, 11, 3, 9))', sandbox);
    assert.ok(options.some(o => o.label === 'November 2026'), 'settled months stay listed');
});

test('index.html ships a single switch handler with no checkbox/label double-fire', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.ok(html.includes('id="payoff-receipt-sheet"'));
    assert.ok(html.includes('id="payoff-receipt-paid-toggle"'));
    assert.ok(html.includes('role="switch"'));
    assert.ok(html.includes('onclick="togglePayoffReceiptPaid(event)"'));
    assert.ok(html.includes('id="payoff-receipt-paid-meta"'));
    assert.ok(html.includes('id="payoff-receipt-paid-toggle-label"'));
    assert.ok(html.includes('>Mark as Paid<'));

    // The footer must sit outside the scrolling body, after it in the sheet.
    assert.ok(html.indexOf('id="payoff-receipt-paid-toggle"') > html.indexOf('id="payoff-receipt-body"'));

    // Exactly one handler for the switch, and it is a plain button: no wrapped
    // checkbox (`click` + `change` on one interaction would toggle twice).
    assert.equal(html.split('togglePayoffReceiptPaid(').length - 1, 1, 'one inline handler only');
    const toggleStart = html.indexOf('id="payoff-receipt-paid-toggle"');
    const toggleMarkup = html.slice(toggleStart, html.indexOf('</button>', toggleStart));
    assert.ok(!toggleMarkup.includes('<input'), 'the switch is not a checkbox');
    assert.ok(!toggleMarkup.includes('<label'), 'no label/checkbox pair can double-fire');
});

test('a settle survives a page reload: the snapshot restores the stamp on reopen', async () => {
    // Session 1 — one partner settles November 2026.
    const first = createContext();
    seedElements(first.elements);
    seedNovember(first);
    await vm.runInContext('setPayoffReceiptPaid(true)', first.sandbox);
    const saved = settlementWrite(first.writes[0]);
    assert.equal(saved.key, '2026-11');

    // Session 2 — a fresh page load for the other partner, nothing in memory.
    const second = createContext();
    const { sandbox, elements, listeners } = second;
    seedElements(elements);
    sandbox.loggedInUser = 'Cream';
    sandbox.viewedUser = 'Cream';
    sandbox.globalAllLogsCache = first.sandbox.globalAllLogsCache;
    vm.runInContext('initReceiptSettlementsListener()', sandbox);
    listeners[0].cb(settlementDocSnapshot({ [saved.key]: saved.record }));

    vm.runInContext('openPayoffReceipt(); payoffReceiptYear = 2026; payoffReceiptMonth = 10; renderPayoffReceipt();', sandbox);
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes(localDateLabel(saved.record.paidAt)));
    assert.ok(elements['payoff-receipt-month-select'].innerHTML.includes('November 2026 ✓'));

    // December 2026 (the month after) stays unpaid and clean.
    vm.runInContext('payoffReceiptYear = 2026; payoffReceiptMonth = 11; renderPayoffReceipt();', sandbox);
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.equal(elements['payoff-receipt-paid-meta'].innerText, 'Unsettled');
    assert.ok(!elements['payoff-receipt-sheet'].classList.contains('is-settled'));
    assert.ok(!elements['payoff-receipt-month-select'].innerHTML.includes('December 2026 ✓'));
});





test('a snapshot that predates the write cannot revert a confirmed click', async () => {
    const context = createContext();
    const { sandbox, elements, listeners } = context;
    seedElements(elements);
    vm.runInContext('initReceiptSettlementsListener()', sandbox);
    seedNovember(context);

    context.holdWrites(true);
    const inFlight = vm.runInContext('setPayoffReceiptPaid(true)', sandbox);
    listeners[0].cb(settlementDocSnapshot({}));
    context.releaseWrites();
    await inFlight;

    // Saved, but no snapshot has carried the write yet: the optimistic record
    // still wins, so the switch does not flip back on a late/stale snapshot.
    listeners[0].cb(settlementDocSnapshot({}));
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));
    assert.ok(elements['payoff-receipt-month-select'].innerHTML.includes('November 2026 ✓'));

    // The confirming snapshot hands control back to the server.
    listeners[0].cb(settlementDocSnapshot({
        '2026-11': { paid: true, paidAt: '2026-12-01T07:30:00.000Z', markedBy: 'North' }
    }));
    assert.equal(elements['payoff-receipt-paid-toggle'].disabled, false);

    // From here an authoritative un-paid record wins again (partner undid it).
    listeners[0].cb(settlementDocSnapshot({
        '2026-11': { paid: false, paidAt: null, markedBy: 'Cream' }
    }));
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.ok(!elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));
});

test('a rejected write releases the switch and explains itself', async () => {
    const context = createContext();
    const { sandbox, elements } = context;
    seedElements(elements);
    // A live listener must not leave the switch locked on a rejected write.
    vm.runInContext('initReceiptSettlementsListener()', sandbox);
    seedNovember(context);

    context.setFailWrites(true);
    await vm.runInContext('setPayoffReceiptPaid(true)', sandbox);

    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.equal(elements['payoff-receipt-paid-toggle'].disabled, false, 'the switch is never stuck saving');
    assert.ok(!elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));
    assert.equal(context.toasts.length, 1, 'the rejection is surfaced instead of failing silently');
    assert.ok(String(context.toasts[0].title).toLowerCase().includes('not saved'));
    assert.ok(String(context.toasts[0].subtitle).includes('2026-11'));
});

test('index.html pins a version query on every local asset so fixes reach the browser', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    const refs = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="((?:js|css)\/[^"]+)"/g)].map(m => m[1]);
    assert.ok(refs.length >= 20, 'every local script and stylesheet is listed');
    refs.forEach(ref => assert.match(ref, /\?v=[\w.-]+$/, `${ref} is cache-busted`));
    // The receipt bundle is the one that carries the settlement toggle.
    assert.ok(html.includes('js/receipt.js?v='), 'the receipt bundle is cache-busted too');
});

