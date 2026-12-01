// ============================================================================
// AUREUM — Payoff Receipt Settlement (Paid Toggle) Tests
// ============================================================================
// Covers the shared per-month settlement document (`receiptSettlements/{YYYY-MM}`),
// the footer paid switch + `PAID ✓` stamp, the dropdown ✓ markers, the reversal
// path, and the refined early-month default rule.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const choreMultiplier = require('../js/choreMultiplier.js');
const thermostat = require('../js/thermostat.js');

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
    let chimeCount = 0;
    let failWrites = false;

    const sandbox = {
        console,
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
        showToast() {},
        db: {
            collection(name) {
                return {
                    doc(id) {
                        return {
                            set(payload, opts) {
                                if (failWrites) return Promise.reject(new Error('offline'));
                                writes.push({ collection: name, id, payload, opts: opts || null });
                                return Promise.resolve();
                            },
                            delete() { return Promise.resolve(); }
                        };
                    },
                    add() { return Promise.resolve(); },
                    onSnapshot(cb) {
                        listeners.push({ collection: name, cb });
                        return () => {};
                    }
                };
            }
        },
        firebase: { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } }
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
        chimeCount: () => chimeCount,
        setFailWrites: value => { failWrites = !!value; }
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

function seedNovember(context) {
    context.sandbox.globalAllLogsCache = [
        makeLog('work', 'North', 4, 12, vm.runInContext('new Date(2026, 10, 4, 12)', context.sandbox)),
        makeLog('chore', 'North', 6, undefined, vm.runInContext('new Date(2026, 10, 9, 12)', context.sandbox))
    ];
    vm.runInContext('payoffReceiptYear = 2026; payoffReceiptMonth = 10; renderPayoffReceipt();', context.sandbox);
}

test('settlement document ids are one-based, zero-padded YYYY-MM keys', () => {
    const { sandbox } = createContext();
    assert.equal(vm.runInContext('_receiptSettlementKey(2026, 10)', sandbox), '2026-11');
    assert.equal(vm.runInContext('_receiptSettlementKey(2026, 0)', sandbox), '2026-01');
    assert.equal(vm.runInContext('_receiptSettlementKey(2026, 11)', sandbox), '2026-12');

    const parsed = vm.runInContext("JSON.stringify(_receiptParseSettlementKey('2026-11'))", sandbox);
    assert.deepEqual(JSON.parse(parsed), { year: 2026, month: 10 });
    assert.equal(vm.runInContext("_receiptParseSettlementKey('nope')", sandbox), null);
});

test('marking a month paid writes only paid/paidAt/markedBy to the shared collection', async () => {
    const context = createContext();
    const { sandbox, elements, writes } = context;
    seedElements(elements);
    seedNovember(context);

    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.equal(elements['payoff-receipt-paid-toggle-label'].innerText, 'Mark as Paid');
    assert.equal(elements['payoff-receipt-paid-meta'].innerText, 'Unsettled');
    assert.equal(context.chimeCount(), 0);

    await vm.runInContext('setPayoffReceiptPaid(true)', sandbox);

    assert.equal(writes.length, 1);
    assert.equal(writes[0].collection, 'receiptSettlements');
    assert.equal(writes[0].id, '2026-11');
    assert.deepEqual(Object.keys(writes[0].payload).sort(), ['markedBy', 'paid', 'paidAt']);
    assert.equal(writes[0].payload.paid, true);
    assert.equal(writes[0].payload.markedBy, 'North');
    assert.match(writes[0].payload.paidAt, /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);

    // Stamp, date, toggle state, settled accent, and the confirmation chime.
    assert.equal(context.chimeCount(), 1, 'the chime fires once when switching ON');
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    assert.ok(elements['payoff-receipt-paid-toggle'].classList.contains('is-paid'));
    assert.equal(elements['payoff-receipt-paid-toggle-label'].innerText, 'Settled');
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes(localDateLabel(writes[0].payload.paidAt)));
    assert.ok(elements['payoff-receipt-sheet'].classList.contains('is-settled'));

    // The month dropdown marks the settled statement.
    assert.ok(elements['payoff-receipt-month-select'].innerHTML.includes('November 2026 ✓'));
    assert.ok(!elements['payoff-receipt-month-select'].innerHTML.includes('December 2026 ✓'));

test('reversing the toggle clears the record, stamp, and accent without a chime', async () => {
    const context = createContext();
    const { sandbox, elements, writes } = context;
    seedElements(elements);
    seedNovember(context);

    await vm.runInContext('setPayoffReceiptPaid(true)', sandbox);
    await vm.runInContext('setPayoffReceiptPaid(false)', sandbox);

    assert.equal(writes.length, 2);
    assert.equal(writes[1].id, '2026-11');
    assert.equal(writes[1].payload.paid, false);
    assert.equal(writes[1].payload.paidAt, null);
    assert.equal(writes[1].payload.markedBy, 'North');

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
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0].collection, 'receiptSettlements');

    seedNovember(context);

    // Cream settles November; North's open receipt updates without a reload.
    listeners[0].cb({
        forEach(fn) {
            fn({ id: '2026-11', data: () => ({ paid: true, paidAt: '2026-12-01T09:15:00.000Z', markedBy: 'Cream' }) });
        }
    });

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

test('a failed write reverts the optimistic stamp so the receipt mirrors Firestore', async () => {
    const context = createContext();
    const { sandbox, elements } = context;
    seedElements(elements);
    seedNovember(context);

    context.setFailWrites(true);
    await vm.runInContext('setPayoffReceiptPaid(true)', sandbox);

    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.equal(elements['payoff-receipt-paid-meta'].innerText, 'Unsettled');
    assert.ok(!elements['payoff-receipt-sheet'].classList.contains('is-settled'));
    assert.equal(elements['payoff-receipt-paid-toggle'].disabled, false);
    assert.equal(vm.runInContext('Object.keys(receiptSettlementsCache).length', sandbox), 0);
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

test('index.html ships the settlement footer switch and settled sheet hook', () => {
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
});


test('a settle survives a page reload: the snapshot restores the stamp on reopen', async () => {
    // Session 1 — one partner settles November 2026.
    const first = createContext();
    seedElements(first.elements);
    seedNovember(first);
    await vm.runInContext('setPayoffReceiptPaid(true)', first.sandbox);
    const saved = first.writes[0];
    assert.equal(saved.id, '2026-11');

    // Session 2 — a fresh page load for the other partner, nothing in memory.
    const second = createContext();
    const { sandbox, elements } = second;
    seedElements(elements);
    sandbox.loggedInUser = 'Cream';
    sandbox.viewedUser = 'Cream';
    sandbox.globalAllLogsCache = first.sandbox.globalAllLogsCache;
    vm.runInContext('initReceiptSettlementsListener()', sandbox);
    second.listeners[0].cb({
        forEach(fn) { fn({ id: saved.id, data: () => saved.payload }); }
    });

    vm.runInContext('openPayoffReceipt(); payoffReceiptYear = 2026; payoffReceiptMonth = 10; renderPayoffReceipt();', sandbox);
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'true');
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes('PAID ✓'));
    assert.ok(elements['payoff-receipt-paid-meta'].innerHTML.includes(localDateLabel(saved.payload.paidAt)));
    assert.ok(elements['payoff-receipt-month-select'].innerHTML.includes('November 2026 ✓'));
    assert.ok(!elements['payoff-receipt-sheet'].classList.contains('hidden'));

    // December 2026 (the month after) stays unpaid and clean.
    vm.runInContext('payoffReceiptYear = 2026; payoffReceiptMonth = 11; renderPayoffReceipt();', sandbox);
    assert.equal(elements['payoff-receipt-paid-toggle'].getAttribute('aria-checked'), 'false');
    assert.equal(elements['payoff-receipt-paid-meta'].innerText, 'Unsettled');
    assert.ok(!elements['payoff-receipt-sheet'].classList.contains('is-settled'));
    assert.ok(!elements['payoff-receipt-month-select'].innerHTML.includes('December 2026 ✓'));
});

});
