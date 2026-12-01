// ============================================================================
// AUREUM — Payoff Receipt History Switcher Tests
// ============================================================================
// Covers the statement's period picker: which months are offered (derived from
// the already-loaded logs array), the first-5-days default rule, and the
// dropdown / arrow / date-range sync when the modal renders.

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
        showToast() {},
        db: {
            collection: () => ({
                add: async () => {},
                doc: () => ({ set: async () => {}, delete: async () => {} })
            })
        },
        firebase: { firestore: { FieldValue: { serverTimestamp: () => 'SERVER_TS' } } }
    };
    sandbox.global = sandbox;
    vm.createContext(sandbox);
    const source = fs.readFileSync(path.join(__dirname, '..', 'js', 'receipt.js'), 'utf8');
    vm.runInContext(source, sandbox, { filename: 'receipt.js' });
    return { sandbox, elements };
}

/** Registers the modal/chrome elements the receipt touches at runtime. */
function seedElements(elements) {
    [
        'payoff-receipt-modal', 'payoff-receipt-body', 'payoff-receipt-month-select',
        'payoff-receipt-month-range', 'payoff-receipt-prev', 'payoff-receipt-next',
        'payoff-receipt-due-badge', 'open-payoff-receipt-btn'
    ].forEach(id => { elements[id] = makeElement(id); });
    return elements;
}

function makeLog(type, user, hours, points, date) {
    return { type, user, hours, points, timestamp: date };
}

function monthKey(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}


test('receipt month options are the current month, the previous month, and earlier logged months', () => {
    const { sandbox } = createContext();
    const now = vm.runInContext('new Date()', sandbox);
    const prevDate = vm.runInContext(`new Date(${now.getFullYear()}, ${now.getMonth()} - 1, 15, 12)`, sandbox);
    const olderDate = vm.runInContext(`new Date(${now.getFullYear()}, ${now.getMonth()} - 4, 9, 12)`, sandbox);
    const oldestDate = vm.runInContext(`new Date(${now.getFullYear()}, ${now.getMonth()} - 9, 9, 12)`, sandbox);
    const futureDate = vm.runInContext(`new Date(${now.getFullYear()}, ${now.getMonth()} + 1, 9, 12)`, sandbox);

    sandbox.globalAllLogsCache = [
        makeLog('work', 'North', 2, 6, olderDate),
        makeLog('chore', 'Cream', 1, undefined, olderDate),
        makeLog('work', 'North', 3, 9, oldestDate),
        makeLog('chore', 'North', 2, undefined, prevDate),
        makeLog('workout', 'North', 1, undefined, olderDate), // ignored log type
        makeLog('work', 'North', 4, 12, futureDate) // future month, never offered
    ];

    const options = vm.runInContext('getPayoffReceiptMonthOptions()', sandbox);
    const keys = options.map(o => o.key);

    assert.equal(keys[0], monthKey(now), 'current calendar month comes first');
    assert.equal(keys[1], monthKey(prevDate), 'previous month is always offered');
    assert.ok(keys.includes(monthKey(olderDate)), 'earlier month with logs is offered');
    assert.ok(keys.includes(monthKey(oldestDate)), 'oldest month with logs is offered');
    assert.ok(!keys.includes(monthKey(futureDate)), 'future months are never offered');
    assert.equal(new Set(keys).size, keys.length, 'no duplicate periods');

    // Newest-first ordering: strictly descending month index.
    const ordinals = options.map(o => o.year * 12 + o.month);
    for (let i = 1; i < ordinals.length; i++) {
        assert.ok(ordinals[i - 1] > ordinals[i], 'options are sorted newest first');
    }

    // Labels read like `November 2026`.
    assert.match(options[0].label, /^[A-Z][a-z]+ \d{4}$/);
    assert.ok(options[0].label.endsWith(String(now.getFullYear())));
});

test('receipt date-range caption describes the selected month span', () => {
    const { sandbox } = createContext();
    assert.equal(vm.runInContext('_receiptMonthRangeLabel(2026, 10)', sandbox), 'Nov 1 – Nov 30, 2026');
    assert.equal(vm.runInContext('_receiptMonthRangeLabel(2026, 11)', sandbox), 'Dec 1 – Dec 31, 2026');
    assert.equal(vm.runInContext('_receiptMonthRangeLabel(2026, 1)', sandbox), 'Feb 1 – Feb 28, 2026');
    assert.equal(vm.runInContext('_receiptMonthRangeLabel(2024, 1)', sandbox), 'Feb 1 – Feb 29, 2024');
});

test('opening on the first 5 days of a new month defaults to last month when it has logs', () => {
    const { sandbox } = createContext();
    sandbox.globalAllLogsCache = [
        makeLog('work', 'North', 4, 12, vm.runInContext('new Date(2026, 10, 12, 12)', sandbox)),
        makeLog('chore', 'North', 6, undefined, vm.runInContext('new Date(2026, 10, 20, 12)', sandbox))
    ];

    for (const day of [1, 2, 3, 4, 5]) {
        const period = vm.runInContext(`resolvePayoffReceiptDefaultPeriod(new Date(2026, 11, ${day}, 9))`, sandbox);
        assert.equal(period.year, 2026, `day ${day} stays in the same year`);
        assert.equal(period.month, 10, `day ${day} opens on November 2026`);
    }

    // Day 6 leaves the early-month window.
    const outside = vm.runInContext('resolvePayoffReceiptDefaultPeriod(new Date(2026, 11, 6, 9))', sandbox);
    assert.equal(outside.month, 11, 'outside the first 5 days the current month is used');
});

test('the default stays on the current month when it has logs or the month before is empty', () => {
    const { sandbox } = createContext();
    sandbox.globalAllLogsCache = [
        makeLog('work', 'Cream', 3, 9, vm.runInContext('new Date(2026, 11, 2, 9)', sandbox)),
        makeLog('work', 'North', 4, 12, vm.runInContext('new Date(2026, 10, 12, 12)', sandbox))
    ];

    const busyCurrent = vm.runInContext('resolvePayoffReceiptDefaultPeriod(new Date(2026, 11, 3, 9))', sandbox);
    assert.equal(busyCurrent.month, 11, 'current month with logs wins');

    sandbox.globalAllLogsCache = [];
    const emptyHistory = vm.runInContext('resolvePayoffReceiptDefaultPeriod(new Date(2026, 11, 1, 9))', sandbox);
    assert.equal(emptyHistory.month, 11, 'no previous-month logs means no backtracking');
});

test('the modal switches months, renders any selected month, and resets on close', () => {
    const { sandbox, elements } = createContext();
    seedElements(elements);

    const now = vm.runInContext('new Date()', sandbox);
    const currentKey = monthKey(now);
    const prevDate = vm.runInContext(`new Date(${now.getFullYear()}, ${now.getMonth()} - 1, 15, 12)`, sandbox);
    const prevKey = monthKey(prevDate);
    const olderDate = vm.runInContext(`new Date(${now.getFullYear()}, ${now.getMonth()} - 3, 15, 12)`, sandbox);
    const olderKey = monthKey(olderDate);

    sandbox.globalAllLogsCache = [
        makeLog('work', 'North', 6, 18, prevDate),
        makeLog('chore', 'North', 12, undefined, prevDate),
        makeLog('work', 'Cream', 4, 12, olderDate)
    ];

    // The trigger must stay clickable/visible all month long.
    vm.runInContext('updatePayoffReceiptButtonState()', sandbox);
    assert.equal(elements['open-payoff-receipt-btn'].disabled, false);

    vm.runInContext('openPayoffReceipt()', sandbox);
    const expectedDefault = vm.runInContext('resolvePayoffReceiptDefaultPeriod()', sandbox);
    const expectedKey = `${expectedDefault.year}-${String(expectedDefault.month + 1).padStart(2, '0')}`;

    const select = elements['payoff-receipt-month-select'];
    assert.equal(select.value, expectedKey, 'dropdown shows the default period');
    assert.ok(select.innerHTML.includes(`value="${currentKey}"`), 'current month is offered');
    assert.ok(select.innerHTML.includes(`value="${prevKey}"`), 'previous month is offered');
    assert.ok(select.innerHTML.includes(`value="${olderKey}"`), 'earlier logged month is offered');
    assert.equal(select.innerHTML.indexOf(`<option value="${currentKey}">`), 0, 'current month is listed first');
    assert.match(elements['payoff-receipt-month-range'].innerText, /^[A-Z][a-z]{2} 1 – [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
    assert.ok(elements['payoff-receipt-body'].innerHTML.includes('Aureum Monthly Statement'));

    // Current month selected -> the forward arrow is disabled.
    vm.runInContext(`payoffReceiptYear = ${now.getFullYear()}; payoffReceiptMonth = ${now.getMonth()}; renderPayoffReceipt();`, sandbox);
    assert.equal(elements['payoff-receipt-next'].disabled, true, 'next arrow disabled on the current month');
    assert.equal(elements['payoff-receipt-prev'].disabled, false, 'previous arrow available');

    // ‹ steps back to the previous month and re-renders its statement.
    vm.runInContext('shiftPayoffReceiptMonth(-1)', sandbox);
    assert.equal(select.value, prevKey);
    assert.equal(elements['payoff-receipt-next'].disabled, false);
    const prevTitle = vm.runInContext(`_receiptPeriodLabel(${prevDate.getFullYear()}, ${prevDate.getMonth()})`, sandbox);
    assert.ok(elements['payoff-receipt-body'].innerHTML.includes(prevTitle));
    assert.ok(elements['payoff-receipt-body'].innerHTML.includes('Tier 1'), 'previous month keeps its own chore tier');

    // › walks forward again and lands back on the current calendar month.
    vm.runInContext('shiftPayoffReceiptMonth(1)', sandbox);
    assert.equal(select.value, currentKey);
    assert.equal(elements['payoff-receipt-next'].disabled, true);

    // The dropdown handler jumps straight to a chosen month.
    vm.runInContext(`selectPayoffReceiptMonth('${olderKey}')`, sandbox);
    assert.equal(select.value, olderKey);

    // Closing drops the browsing period so reopening re-applies the default.
    vm.runInContext('closePayoffReceipt()', sandbox);
    assert.equal(vm.runInContext('payoffReceiptYear === null && payoffReceiptMonth === null', sandbox), true);

    vm.runInContext('openPayoffReceipt()', sandbox);
    assert.equal(select.value, expectedKey, 'reopening applies the default rule fresh');
});


test('the receipt lists both partners\' tiers, caps, spillover, and payouts for the month', () => {
    const { sandbox } = createContext();
    const y = 2026, m = 8; // September 2026
    // Distinct partner caps prove each partner is stated with their own settings.
    sandbox.duoPresenceData.Cream.settings = { monthlyCash: 4000, weeklyHours: 10, maxBonusCapPct: 125 };
    sandbox.globalAllLogsCache = [
        makeLog('work', 'North', 50, 135, vm.runInContext(`new Date(${y}, ${m}, 2, 12)`, sandbox)),
        makeLog('chore', 'North', 50, undefined, vm.runInContext(`new Date(${y}, ${m}, 3, 12)`, sandbox)),
        makeLog('work', 'Cream', 4, 12, vm.runInContext(`new Date(${y}, ${m}, 4, 12)`, sandbox)),
        makeLog('chore', 'Cream', 5, undefined, vm.runInContext(`new Date(${y}, ${m}, 5, 12)`, sandbox))
    ];

    const html = vm.runInContext(`_buildPayoffReceiptHtml(computePayoffReceiptData(${y}, ${m}))`, sandbox);
    assert.ok(html.includes('Tier 5'), 'maxed chore tier is listed');
    assert.ok(html.includes('×1.25'), 'the earned multiplier is listed');
    assert.ok(html.includes('Cap ฿10,000'), 'North\'s personal cap is listed');
    assert.ok(html.includes('Cap ฿5,000'), 'Cream\'s personal cap is listed');
    assert.ok(html.includes('sent'), 'the Co-Op Spillover direction is listed');
    assert.ok(html.includes('+฿1,250.00'), 'the received spillover amount is listed');
});

test('index.html keeps the always-visible trigger and the in-modal month switcher', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
    assert.ok(html.includes('id="open-payoff-receipt-btn"'));
    assert.ok(html.includes('onclick="openPayoffReceipt(event)"'));
    assert.ok(html.includes('id="payoff-receipt-month-select"'));
    assert.ok(html.includes('onchange="selectPayoffReceiptMonth(this.value, event)"'));
    assert.ok(html.includes('id="payoff-receipt-prev"'));
    assert.ok(html.includes('id="payoff-receipt-next"'));
    assert.ok(html.includes('id="payoff-receipt-month-range"'));

    // The trigger markup must not ship pre-hidden or pre-disabled.
    const marker = html.indexOf('id="open-payoff-receipt-btn"');
    const openTagStart = html.lastIndexOf('<button', marker);
    const openTag = html.slice(openTagStart, marker);
    assert.ok(!/\bhidden\b/.test(openTag), 'the trigger button is never pre-hidden');
    assert.ok(!/\bdisabled\b/.test(openTag), 'the trigger button is never pre-disabled');
});
