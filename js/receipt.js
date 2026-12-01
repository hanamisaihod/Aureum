// ============================================================================
// AUREUM — End-of-Month Payoff Receipt (Monthly Statement Modal)
// ============================================================================
// Reuses the pure chore-multiplier engine (js/choreMultiplier.js) and the habit
// thermostat (js/thermostat.js) so the statement always mirrors the dashboard
// math: base work allowance + retroactive chore bonus = final payout.
// ============================================================================

const RECEIPT_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'];
const RECEIPT_MONTH_ABBR = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Temporary modal period state. `null` means "not chosen yet", so every open
// re-derives the default (see resolvePayoffReceiptDefaultPeriod).
let payoffReceiptYear = null;
let payoffReceiptMonth = null;

// ---------------------------------------------------------------------------
// Shared per-month settlement state — activity_feed/latest → receiptSettlements
// ---------------------------------------------------------------------------
// Aureum grants Firestore access per existing collection, and the only shared
// document both partners already read AND write is the guild ticker (see
// initGuildActivityFeedListener in js/ledger.js). The settlement map therefore
// lives inside that same permitted hierarchy — one field per calendar month,
// never per user, so North and Cream always see the same record:
//
//   activity_feed/latest {
//     receiptSettlements: { '2026-11': { paid, paidAt, markedBy } }
//   }
const RECEIPT_SETTLEMENTS_COLLECTION = 'activity_feed';
const RECEIPT_SETTLEMENTS_DOC_ID = 'latest';
const RECEIPT_SETTLEMENTS_FIELD = 'receiptSettlements';
// Safety net for the optimistic write: if the confirming snapshot never lands
// (listener detached, tab suspended, offline queue), the switch is released
// after this long instead of staying locked on "saving" forever.
const RECEIPT_SETTLEMENT_CONFIRM_MS = 10000;

let receiptSettlementsCache = {};
let receiptSettlementsUnsubscribe = null;
// In-flight optimistic write — { key, payload, previous, timer, awaitSnapshot }
// while Firestore saves and until a snapshot actually carries the write.
let receiptSettlementPending = null;

/** Drops the in-flight record (and its safety timer) so snapshots win again. */
function _clearReceiptSettlementPending() {
    if (!receiptSettlementPending) return;
    const timer = receiptSettlementPending.timer;
    if (timer && typeof clearTimeout === 'function') {
        try { clearTimeout(timer); } catch (e) {}
    }
    receiptSettlementPending = null;
}

/**
 * The single month-key helper behind the paid toggle: `YYYY-MM` with a
 * one-based, zero-padded calendar month (`2026-11` is November 2026).
 *
 * The Firestore field, the in-memory cache/listener map, the dropdown option
 * values, and the rendered toggle state all go through it, so a zero-based
 * JavaScript month (0-11) can never be read as a one-based calendar month.
 *
 * @param {number} year
 * @param {number} month - zero-based JavaScript month (0-11)
 * @returns {string} e.g. `2026-11`
 */
function _receiptMonthKey(year, month) {
    const parsedYear = parseInt(year, 10);
    const parsedMonth = parseInt(month, 10);
    const safeYear = Number.isFinite(parsedYear) ? parsedYear : new Date().getFullYear();
    const safeMonth = Number.isFinite(parsedMonth) ? Math.min(Math.max(parsedMonth, 0), 11) : 0;
    return `${safeYear}-${String(safeMonth + 1).padStart(2, '0')}`;
}

/** Firestore settlement key for a month — the same `YYYY-MM` everywhere. */
function _receiptSettlementKey(year, month) {
    return _receiptMonthKey(year, month);
}

/** Parses `2026-11` back into `{year, month}` (month is zero-based). */
function _receiptParseSettlementKey(key) {
    const match = /^(\d{4})-(\d{1,2})$/.exec(String(key || ''));
    if (!match) return null;
    const year = parseInt(match[1], 10);
    const month = parseInt(match[2], 10) - 1;
    if (!Number.isFinite(year) || month < 0 || month > 11) return null;
    return { year, month };
}

function _receiptSettlementRecord(year, month) {
    const rec = receiptSettlementsCache[_receiptSettlementKey(year, month)];
    return rec && typeof rec === 'object' ? rec : null;
}

function _receiptIsSettlementPaid(year, month) {
    const rec = _receiptSettlementRecord(year, month);
    return !!(rec && rec.paid === true);
}

/** `Dec 1, 2026` for an ISO string, epoch ms, Date, or Firestore Timestamp. */
function _receiptPaidDateLabel(value) {
    if (value === null || value === undefined || value === '') return '';
    let d = null;
    if (typeof value === 'string' || typeof value === 'number') d = new Date(value);
    else if (typeof value.toDate === 'function') d = value.toDate();
    else if (typeof value.getTime === 'function') d = value;
    if (!d || typeof d.getTime !== 'function' || isNaN(d.getTime())) return '';
    return `${RECEIPT_MONTH_ABBR[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;
}

/** Soft, warm confirmation chime (existing Aureum Web Audio synth). */
function _receiptPlaySettleChime() {
    if (typeof playReceiptSettleChime === 'function') {
        playReceiptSettleChime();
        return;
    }
    // Older bundles without the dedicated chime still get the save tone.
    if (typeof playTone === 'function') playTone('save');
}

/**
 * Non-blocking notice for a settlement that could not be saved or streamed.
 * Without it a rejected write only reverts the switch, which reads as a UI bug
 * instead of the rules/connection problem it actually is.
 */
function _receiptSettlementToast(title, subtitle, icon, tier) {
    if (typeof showToast !== 'function') return;
    try {
        showToast({
            title: title,
            subtitle: subtitle,
            icon: icon || '⚠️',
            tier: tier || 'silver',
            duration: 4600
        });
    } catch (e) {}
}

/** Firestore document that carries the shared settlement map. */
function _receiptSettlementsDoc() {
    if (typeof db === 'undefined' || !db) return null;
    try {
        return db.collection(RECEIPT_SETTLEMENTS_COLLECTION).doc(RECEIPT_SETTLEMENTS_DOC_ID);
    } catch (e) {
        return null;
    }
}

/** Pulls the `receiptSettlements` month map out of the shared document data. */
function _receiptSettlementMapFromData(data) {
    const next = {};
    const months = data && typeof data === 'object' ? data[RECEIPT_SETTLEMENTS_FIELD] : null;
    if (!months || typeof months !== 'object') return next;
    Object.keys(months).forEach(key => {
        const record = months[key];
        if (record && typeof record === 'object') next[key] = record;
    });
    return next;
}

/** Pulls the `receiptSettlements` month map out of a raw document snapshot. */
function _receiptSettlementMapFromDoc(docSnap) {
    const data = docSnap && typeof docSnap.data === 'function' ? docSnap.data() : null;
    return _receiptSettlementMapFromData(data);
}

/**
 * Real-time listener for the shared settlement map. Keeps the modal's toggle,
 * stamp, date, and dropdown ✓ in sync for both partners without touching the
 * logs / settings / Constellation listeners.
 */
function initReceiptSettlementsListener() {
    if (receiptSettlementsUnsubscribe) stopReceiptSettlementsListener();
    const ref = _receiptSettlementsDoc();
    if (!ref) return;

    // Shared store path: the guild ticker already listens to this exact
    // document, so the receipts ride that listener (one read, not two).
    if (typeof AureumStore !== 'undefined' && AureumStore) {
        receiptSettlementsUnsubscribe = AureumStore.onActivityFeed(
            'receipt:settlements',
            (data, exists) => {
                _applyReceiptSettlementSnapshot(exists ? (data || {}) : {});
            },
            err => {
                try {
                    console.error(`[Aureum] Payoff receipt settlements unavailable (${RECEIPT_SETTLEMENTS_COLLECTION}/${RECEIPT_SETTLEMENTS_DOC_ID}):`, err);
                } catch (e) {}
                _clearReceiptSettlementPending();
                _receiptSettlementToast('Settlements offline', 'Could not stream the paid status of the statements.');
                refreshPayoffReceipt();
            }
        );
        return;
    }

    // Legacy single-document listener (kept for the standalone test harness).
    try {
        receiptSettlementsUnsubscribe = ref.onSnapshot(docSnap => {
            _applyReceiptSettlementSnapshot(_receiptSettlementMapFromDoc(docSnap));
        }, err => {
            // Never fail silently: rules / offline problems must be visible.
            try {
                console.error(`[Aureum] Payoff receipt settlements unavailable (${RECEIPT_SETTLEMENTS_COLLECTION}/${RECEIPT_SETTLEMENTS_DOC_ID}):`, err);
            } catch (e) {}
            // Nothing can confirm an in-flight write without the listener.
            _clearReceiptSettlementPending();
            _receiptSettlementToast('Settlements offline', 'Could not stream the paid status of the statements.');
            refreshPayoffReceipt();
        });
    } catch (e) {
        receiptSettlementsUnsubscribe = null;
        try { console.error('[Aureum] Payoff receipt settlement listener failed:', e); } catch (e2) {}
    }
}

/**
 * Applies one incoming settlement map on top of any optimistic write.
 * A snapshot can land while a toggle is still in flight — and a snapshot that
 * predates the write can land after it was saved. The optimistic record
 * therefore wins until a snapshot actually carries it, so the switch, stamp,
 * and dropdown ✓ never snap back to stale data.
 */
function _applyReceiptSettlementSnapshot(next) {
    const incoming = (next && typeof next === 'object') ? { ...next } : {};
    if (receiptSettlementPending) {
        const pending = receiptSettlementPending;
        const record = incoming[pending.key];
        const confirmed = !!record
            && (record.paid === true) === (pending.payload.paid === true);
        if (confirmed) _clearReceiptSettlementPending();
        else incoming[pending.key] = { ...(record || {}), ...pending.payload };
    }
    receiptSettlementsCache = incoming;
    refreshPayoffReceipt();
}

function stopReceiptSettlementsListener() {
    if (!receiptSettlementsUnsubscribe) return;
    try { receiptSettlementsUnsubscribe(); } catch (e) {}
    receiptSettlementsUnsubscribe = null;
}

function _receiptSettingsFor(user) {
    if (!user) return userSettings || {};
    if (user === loggedInUser) return userSettings || {};
    if (user === viewedUser) {
        if (typeof spectatorSettings !== 'undefined' && spectatorSettings) return spectatorSettings;
        return duoPresenceData?.[user]?.settings || userSettings || {};
    }
    return duoPresenceData?.[user]?.settings || userSettings || {};
}

function _receiptViewedSettings() {
    return _receiptSettingsFor(viewedUser);
}

function _receiptLogsForViewedUser() {
    if (Array.isArray(currentRawLogsCache) && currentRawLogsCache.length > 0) return currentRawLogsCache;
    return duoPresenceData?.[viewedUser]?.logs || [];
}

function _receiptAllLogs() {
    if (Array.isArray(globalAllLogsCache) && globalAllLogsCache.length > 0) return globalAllLogsCache;
    if (Array.isArray(currentRawLogsCache) && currentRawLogsCache.length > 0) return currentRawLogsCache;
    return [...(duoPresenceData?.North?.logs || []), ...(duoPresenceData?.Cream?.logs || [])];
}

function _receiptSumHours(logs, type) {
    return (logs || []).reduce((acc, log) => {
        if (!log || log.type !== type) return acc;
        const hrs = parseFloat(log.hours);
        return Number.isFinite(hrs) && hrs > 0 ? acc + hrs : acc;
    }, 0);
}

function _receiptMoney(value) {
    return `฿${Math.round(Number(value) || 0).toLocaleString('en-US')}`;
}

function _receiptMoney2(value) {
    const num = Math.round((Number(value) || 0) * 100) / 100;
    return `฿${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function _receiptHours(value) {
    const num = parseFloat(value);
    return `${(Number.isFinite(num) ? num : 0).toFixed(2)} h`;
}

/** Switcher/period key — the same `YYYY-MM` the settlement record uses. */
function _receiptPeriodKey(year, month) {
    return _receiptMonthKey(year, month);
}

/**
 * Accepts an optional reference date. Cross-realm safe (Node's vm test harness
 * passes Dates created in another realm, where `instanceof Date` is false).
 */
function _receiptRefDate(now) {
    if (now && typeof now.getTime === 'function') {
        const ms = now.getTime();
        if (Number.isFinite(ms)) return now;
    }
    return new Date();
}

function _receiptPeriodLabel(year, month) {
    return `${RECEIPT_MONTH_NAMES[month]} ${year}`;
}

/**
 * Subtle date-range caption for the selected statement month,
 * e.g. `Nov 1 – Nov 30, 2026`.
 */
function _receiptMonthRangeLabel(year, month) {
    const lastDay = new Date(year, month + 1, 0).getDate();
    const abbr = RECEIPT_MONTH_ABBR[month];
    return `${abbr} 1 – ${abbr} ${lastDay}, ${year}`;
}

/**
 * Statement periods offered by the receipt switcher, newest first:
 * the current calendar month, the month before it, and every earlier month
 * that already has work/chore entries inside the logs array the app has
 * loaded. No extra collection or date math is added — the month stamps come
 * straight from the existing log documents.
 *
 * @param {Date} [now] - Optional reference date (tests / deterministic renders)
 * @returns {Array<{key: string, year: number, month: number, label: string}>}
 */
function getPayoffReceiptMonthOptions(now) {
    const ref = _receiptRefDate(now);
    const currentYear = ref.getFullYear();
    const currentMonth = ref.getMonth();
    const seen = new Set();
    const options = [];

    const add = (year, month) => {
        const key = _receiptPeriodKey(year, month);
        if (seen.has(key)) return;
        seen.add(key);
        options.push({ key, year, month, label: _receiptPeriodLabel(year, month) });
    };

    add(currentYear, currentMonth);
    const prev = new Date(currentYear, currentMonth - 1, 1);
    add(prev.getFullYear(), prev.getMonth());

    // Earlier months that carry logged work or chores, plus any earlier month
    // already settled in the shared collection (so a settled statement stays
    // reachable even if its logs are later edited away). The current month is
    // already first, so anything at/after it is skipped here.
    const earlierMonths = [];
    _receiptAllLogs().forEach(log => {
        if (!log || (log.type !== 'work' && log.type !== 'chore')) return;
        const d = getLogDate(log);
        if (!d || isNaN(d.getTime())) return;
        const year = d.getFullYear();
        const month = d.getMonth();
        if (year > currentYear || (year === currentYear && month >= currentMonth)) return;
        earlierMonths.push({ year, month });
    });
    Object.keys(receiptSettlementsCache || {}).forEach(key => {
        if (!_receiptIsSettlementPaidRecord(receiptSettlementsCache[key])) return;
        const parsed = _receiptParseSettlementKey(key);
        if (!parsed) return;
        if (parsed.year > currentYear || (parsed.year === currentYear && parsed.month >= currentMonth)) return;
        earlierMonths.push(parsed);
    });
    earlierMonths.sort((a, b) => (b.year * 12 + b.month) - (a.year * 12 + a.month));
    earlierMonths.forEach(entry => add(entry.year, entry.month));

    return options;
}

function _receiptIsSettlementPaidRecord(rec) {
    return !!(rec && typeof rec === 'object' && rec.paid === true);
}

function _receiptMonthLoggedHours(year, month, logs) {
    return (logs || []).reduce((total, log) => {
        if (!log || (log.type !== 'work' && log.type !== 'chore')) return total;
        const d = getLogDate(log);
        if (!d || isNaN(d.getTime()) || d.getFullYear() !== year || d.getMonth() !== month) return total;
        const hrs = parseFloat(log.hours);
        return Number.isFinite(hrs) && hrs > 0 ? total + hrs : total;
    }, 0);
}

/**
 * Opening period for the receipt. During the first 5 days of a new month, if
 * the fresh month has no logged hours yet while the previous month does AND
 * that previous month is still unsettled, the statement opens on last month so
 * closing it out takes zero extra clicks. Once last month is marked paid the
 * default returns to the current calendar month.
 *
 * @param {Date} [now] - Optional reference date (tests / deterministic renders)
 * @returns {{year: number, month: number}}
 */
function resolvePayoffReceiptDefaultPeriod(now) {
    const ref = _receiptRefDate(now);
    const year = ref.getFullYear();
    const month = ref.getMonth();
    if (ref.getDate() <= 5) {
        const prev = new Date(year, month - 1, 1);
        const prevYear = prev.getFullYear();
        const prevMonth = prev.getMonth();
        const logs = _receiptAllLogs();
        if (_receiptMonthLoggedHours(year, month, logs) <= 0
            && _receiptMonthLoggedHours(prevYear, prevMonth, logs) > 0
            && !_receiptIsSettlementPaid(prevYear, prevMonth)) {
            return { year: prevYear, month: prevMonth };
        }
    }
    return { year, month };
}

function _receiptActivePeriod() {
    const now = new Date();
    return {
        year: payoffReceiptYear === null ? now.getFullYear() : payoffReceiptYear,
        month: payoffReceiptMonth === null ? now.getMonth() : payoffReceiptMonth
    };
}

function _receiptDuoMonthTotals(year, month) {
    const totals = {
        North: { workH: 0, choreH: 0 },
        Cream: { workH: 0, choreH: 0 }
    };
    _receiptAllLogs().forEach(log => {
        const user = log?.user;
        if (user !== 'North' && user !== 'Cream') return;
        const d = getLogDate(log);
        if (!d || isNaN(d.getTime()) || d.getFullYear() !== year || d.getMonth() !== month) return;
        const hrs = parseFloat(log.hours);
        if (!Number.isFinite(hrs) || hrs <= 0) return;
        if (log.type === 'work') totals[user].workH += hrs;
        else if (log.type === 'chore') totals[user].choreH += hrs;
    });
    return {
        North: totals.North,
        Cream: totals.Cream,
        workH: totals.North.workH + totals.Cream.workH,
        choreH: totals.North.choreH + totals.Cream.choreH
    };
}

function updatePayoffReceiptButtonState() {
    const btn = $('open-payoff-receipt-btn');
    if (!btn) return;
    // The trigger stays available all month long — including the first days of a
    // new month where the fresh month still has zero logged hours/earnings.
    btn.classList.remove('hidden');
    btn.disabled = false;
    btn.setAttribute('aria-haspopup', 'dialog');
    const now = new Date();
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const daysLeft = lastDay - now.getDate();
    // A settled month is closed out, so it never nags with the due pulse.
    const settled = _receiptIsSettlementPaid(now.getFullYear(), now.getMonth());
    const isDue = !settled && daysLeft <= 2; // final 3 calendar days (e.g. 29th-31st or 28th-30th)
    btn.classList.toggle('is-due', isDue);
    btn.classList.toggle('is-settled', settled);
    btn.title = settled
        ? 'This month is marked paid — open the receipt to review or undo'
        : (isDue
            ? `Month closes in ${daysLeft + 1} day${daysLeft === 0 ? '' : 's'} — generate the payoff receipt`
            : 'Generate your monthly payoff receipt');
    const badge = $('payoff-receipt-due-badge');
    if (badge) {
        badge.classList.toggle('hidden', !isDue);
        badge.innerText = daysLeft === 0 ? 'Final day' : `${daysLeft + 1}d left`;
    }
}

function openPayoffReceipt(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    // The period is reset on close, so the default rule (current month, or last
    // month during the first 5 days of a fresh month) is evaluated fresh here.
    if (payoffReceiptYear === null || payoffReceiptMonth === null) {
        const period = resolvePayoffReceiptDefaultPeriod();
        payoffReceiptYear = period.year;
        payoffReceiptMonth = period.month;
    }
    const modal = $('payoff-receipt-modal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
    renderPayoffReceipt();
    playTone('save');
}

function closePayoffReceipt(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const modal = $('payoff-receipt-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
    // Drop the temporary browsing period so reopening later starts from the
    // default again instead of the last month that was inspected.
    payoffReceiptYear = null;
    payoffReceiptMonth = null;
}

/**
 * Steps the statement one available period older (`delta < 0`) or newer.
 * Navigation is limited to the periods offered by the dropdown, so the
 * newest arrow always stops on the current calendar month.
 */
function shiftPayoffReceiptMonth(delta, e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const step = (parseInt(delta, 10) || 0) < 0 ? -1 : 1;
    const periods = getPayoffReceiptMonthOptions().slice().reverse(); // oldest -> newest
    if (periods.length === 0) return;
    const active = _receiptActivePeriod();
    const activeKey = _receiptPeriodKey(active.year, active.month);
    const index = periods.findIndex(p => p.key === activeKey);
    const nextIndex = index === -1
        ? periods.length - 1
        : Math.min(Math.max(index + step, 0), periods.length - 1);
    const next = periods[nextIndex];
    if (!next || next.key === activeKey) return;
    payoffReceiptYear = next.year;
    payoffReceiptMonth = next.month;
    renderPayoffReceipt();
    playTone('step');
}

/** Dropdown handler: switches the statement to the chosen YYYY-MM value. */
function selectPayoffReceiptMonth(value, e) {
    if (e && e.stopPropagation) e.stopPropagation();
    const parsed = _receiptParseSettlementKey(value);
    if (!parsed) return;
    const year = parsed.year;
    const month = parsed.month;
    const active = _receiptActivePeriod();
    if (year === active.year && month === active.month) return;
    payoffReceiptYear = year;
    payoffReceiptMonth = month;
    renderPayoffReceipt();
    playTone('step');
}

function refreshPayoffReceipt() {
    updatePayoffReceiptButtonState();
    const modal = $('payoff-receipt-modal');
    if (modal && !modal.classList.contains('hidden')) renderPayoffReceipt();
}

// ---------------------------------------------------------------------------
// Paid toggle — shared settlement for the month on screen
// ---------------------------------------------------------------------------

/**
 * Paints the footer switch, the `PAID ✓` stamp, the settled date, and the
 * card's settled accent for the selected month. Pure DOM sync: every value
 * comes from the shared settlement cache, never a per-user field.
 */
function _renderPayoffReceiptSettlement(year, month) {
    const paid = _receiptIsSettlementPaid(year, month);
    const key = _receiptSettlementKey(year, month);
    const isPending = !!(receiptSettlementPending && receiptSettlementPending.key === key);
    const monthLabel = _receiptPeriodLabel(year, month);

    const sheet = $('payoff-receipt-sheet');
    if (sheet) sheet.classList.toggle('is-settled', paid);

    const toggle = $('payoff-receipt-paid-toggle');
    if (toggle) {
        toggle.setAttribute('aria-checked', String(paid));
        toggle.classList.toggle('is-paid', paid);
        toggle.classList.toggle('is-saving', isPending);
        toggle.disabled = isPending;
        toggle.title = paid ? 'Undo settlement' : 'Mark this month as paid';
        toggle.setAttribute('aria-label', paid
            ? `${monthLabel} statement is paid. Switch to unpaid.`
            : `Mark the ${monthLabel} statement as paid`);
        const labelEl = $('payoff-receipt-paid-toggle-label');
        if (labelEl) {
            const nextLabel = paid ? 'Settled' : 'Mark as Paid';
            if (labelEl.innerText !== nextLabel) labelEl.innerText = nextLabel;
        }
    }

    const meta = $('payoff-receipt-paid-meta');
    if (meta) {
        if (paid) {
            const record = _receiptSettlementRecord(year, month);
            const dateLabel = _receiptPaidDateLabel(record && record.paidAt);
            const markup = `<span class="receipt-paid-stamp">PAID ✓</span>`
                + (dateLabel ? `<span class="receipt-paid-date">${escapeHtml(dateLabel)}</span>` : '');
            if (meta.innerHTML !== markup) meta.innerHTML = markup;
            meta.classList.remove('text-slate-500');
            meta.classList.add('text-emerald-200');
        } else {
            if (meta.innerText !== 'Unsettled' || meta.innerHTML) {
                meta.innerHTML = '';
                meta.innerText = 'Unsettled';
            }
            meta.classList.remove('text-emerald-200');
            meta.classList.add('text-slate-500');
        }
    }
}

/** Repaints the footer switch, stamp, and switcher ✓ for the visible month. */
function _paintPayoffReceiptSettlement() {
    const active = _receiptActivePeriod();
    _renderPayoffReceiptSettlement(active.year, active.month);
    _renderPayoffReceiptPeriodControls(active.year, active.month);
}

/**
 * Writes the shared settlement for the month currently on screen. Both
 * partners read the same `activity_feed/latest` record, so a toggle here flips
 * the stamp for North and Cream alike.
 *
 * @param {boolean} paid - target state
 * @returns {Promise<void>}
 */
async function setPayoffReceiptPaid(paid) {
    const active = _receiptActivePeriod();
    const year = active.year;
    const month = active.month;
    const key = _receiptSettlementKey(year, month);
    const nextPaid = !!paid;
    // One write per month at a time: a second click while saving is ignored.
    if (receiptSettlementPending && receiptSettlementPending.key === key) return;

    const ref = _receiptSettlementsDoc();
    if (!ref) {
        try { console.error('[Aureum] Payoff receipt toggle needs Firestore, which is unavailable.'); } catch (e) {}
        _receiptSettlementToast('Settlement unavailable', 'Firestore is not connected, so this statement cannot be saved.');
        return;
    }

    const payload = {
        paid: nextPaid,
        paidAt: nextPaid ? new Date().toISOString() : null,
        markedBy: (typeof loggedInUser !== 'undefined' && loggedInUser) ? loggedInUser : null
    };
    const previous = receiptSettlementsCache[key];

    // The chime is tied to the user gesture: fire it the instant the switch
    // goes ON, never on the reversal.
    if (nextPaid) _receiptPlaySettleChime();

    // 1. Optimistic state first, so the switch, stamp, date, and dropdown ✓
    //    move with the click instead of waiting for the round trip.
    receiptSettlementsCache[key] = { ...(previous || {}), ...payload };
    // With a live listener the write only counts as settled once a snapshot
    // carries it (see initReceiptSettlementsListener); the timer is the safety
    // net for a confirmation that never arrives.
    const awaitSnapshot = !!receiptSettlementsUnsubscribe;
    const timer = (awaitSnapshot && typeof setTimeout === 'function')
        ? setTimeout(() => {
            _clearReceiptSettlementPending();
            _paintPayoffReceiptSettlement();
            updatePayoffReceiptButtonState();
        }, RECEIPT_SETTLEMENT_CONFIRM_MS)
        : null;
    receiptSettlementPending = { key, payload, previous, timer, awaitSnapshot };
    _paintPayoffReceiptSettlement();

    let failed = false;
    try {
        // 2. Nested month map + merge: only this month's leaf fields are
        //    patched, so the guild ticker and other months stay untouched.
        await ref.set({ [RECEIPT_SETTLEMENTS_FIELD]: { [key]: payload } }, { merge: true });
    } catch (err) {
        failed = true;
        // Surface the rejection instead of failing silently, then mirror
        // Firestore so the receipt never claims a payment it did not save.
        try { console.error(`[Aureum] Payoff receipt settlement write failed for ${key}:`, err); } catch (e) {}
        _receiptSettlementToast('Settlement not saved', `Firestore refused the write for ${key} — check the database rules.`);
        if (previous === undefined) delete receiptSettlementsCache[key];
        else receiptSettlementsCache[key] = previous;
    } finally {
        // A rejection always releases the switch. A saved write stays locked
        // until the listener confirms it — or immediately when there is no
        // listener that could ever confirm it.
        if (receiptSettlementPending && receiptSettlementPending.key === key
            && (failed || !receiptSettlementPending.awaitSnapshot)) {
            _clearReceiptSettlementPending();
        }
        // 3. Repaint from the state above — never from a stale snapshot.
        _paintPayoffReceiptSettlement();
        updatePayoffReceiptButtonState();
    }
}

/**
 * Footer switch handler: flips the selected month's settlement state.
 *
 * The inline `onclick` is the only listener on the switch, and the event is
 * claimed on the way in, so a duplicated or bubbled dispatch of the same click
 * can never toggle it straight back (`false → true → false`).
 */
function togglePayoffReceiptPaid(e) {
    if (e && e.stopPropagation) e.stopPropagation();
    if (e && typeof e === 'object') {
        if (e.__aureumReceiptToggle) return;
        try { e.__aureumReceiptToggle = true; } catch (err) {}
    }
    const active = _receiptActivePeriod();
    const key = _receiptSettlementKey(active.year, active.month);
    if (receiptSettlementPending && receiptSettlementPending.key === key) return;
    return setPayoffReceiptPaid(!_receiptIsSettlementPaid(active.year, active.month));
}

document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    const modal = $('payoff-receipt-modal');
    if (modal && !modal.classList.contains('hidden')) closePayoffReceipt(e);
});

try { updatePayoffReceiptButtonState(); } catch (e) {}


/**
 * Builds every figure shown on the payoff statement for one calendar month.
 * Through a month the logs are filtered `1st 00:00` -> `last day 23:59:59`;
 * the same helpers the dashboard uses keep the totals reconciled.
 *
 * @param {number} year
 * @param {number} month - zero-based calendar month
 * @returns {Object}
 */
function computePayoffReceiptData(year, month) {
    const now = new Date();
    const monthTitle = `${RECEIPT_MONTH_NAMES[month]} ${year}`;
    const isCurrent = (year === now.getFullYear() && month === now.getMonth());
    const monthEndMs = new Date(year, month + 1, 0, 23, 59, 59, 999).getTime();
    const refMs = isCurrent ? Date.now() : monthEndMs;

    const monthLogs = _receiptLogsForViewedUser().filter(log => {
        const d = getLogDate(log);
        return d && !isNaN(d.getTime()) && d.getFullYear() === year && d.getMonth() === month;
    });
    const workLogs = monthLogs.filter(l => l.type === 'work');
    const workH = _receiptSumHours(monthLogs, 'work');
    const choreH = _receiptSumHours(monthLogs, 'chore');
    const workoutH = _receiptSumHours(monthLogs, 'workout');
    const monthlyPoints = workLogs.reduce((acc, l) => {
        const pts = parseFloat(l.points);
        return acc + (Number.isFinite(pts) ? pts : 0);
    }, 0);
    const activeDays = new Set(monthLogs.map(l => {
        const d = getLogDate(l);
        return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
    })).size;

    const settings = _receiptViewedSettings();
    const targetCash = parseFloat(settings.monthlyCash) || 8000;
    const weeklyHours = parseFloat(settings.weeklyHours) || 10;
    const maxBonusPct = parseFloat(settings.maxBonusCapPct) || 125;
    const targetPts = weeklyHours * 12;
    const pointRate = targetPts > 0 ? (targetCash / targetPts) : 0;
    const maxCash = targetCash * (maxBonusPct / 100);
    const baseAllowance = Math.min(monthlyPoints * pointRate, maxCash);
    const breakdown = calculateMonthlyAllowanceBreakdown(baseAllowance, choreH, maxCash);

    // Co-Op Spillover is recomputed from the complete duo snapshot so the
    // statement's "Final Allowance Payout" matches the dashboard to the cent.
    // The raw breakdown shows what was earned before the personal ceiling.
    const rawBreakdown = calculateMonthlyAllowanceBreakdown(monthlyPoints * pointRate, choreH);
    const partner = viewedUser === 'North' ? 'Cream' : 'North';
    let duoAllowance = null;
    if (typeof computeDuoMonthlyAllowance === 'function') {
        const settingsMap = {
            North: _receiptSettingsFor('North'),
            Cream: _receiptSettingsFor('Cream')
        };
        // The viewed user's figures must use exactly the settings above.
        settingsMap[viewedUser] = settings;
        duoAllowance = computeDuoMonthlyAllowance(_receiptAllLogs(), settingsMap, year, month);
    }
    const spillover = duoAllowance ? (duoAllowance[viewedUser] || null) : null;
    const spilloverSent = spillover ? (Number(spillover.spilloverSent) || 0) : 0;
    const spilloverReceived = spillover ? (Number(spillover.spilloverReceived) || 0) : 0;
    const hasSpillover = spilloverSent > 0 || spilloverReceived > 0;
    const personalCappedEarned = spillover ? spillover.personalCappedEarned : breakdown.finalMonthlyAllowance;
    const finalPayout = spillover ? spillover.finalPayout : breakdown.finalMonthlyAllowance;
    const displayBreakdown = hasSpillover ? rawBreakdown : breakdown;

    // The statement's thermostat describes the whole calendar month (month-to-date
    // while the current month is open), so the window tracks the month span rather
    // than the engine's default trailing 7 days.
    const thermostatDayMs = (typeof THERMOSTAT_DAY_MS === 'number' && THERMOSTAT_DAY_MS > 0)
        ? THERMOSTAT_DAY_MS
        : 86400000;
    const monthStartMs = new Date(year, month, 1).getTime();
    const monthWindowDays = Math.max(1, Math.round((refMs - monthStartMs) / thermostatDayMs));
    const thermostat = typeof computeHabitThermostat === 'function'
        ? computeHabitThermostat(monthLogs, settings, refMs, { windowDays: monthWindowDays })
        : { state: 'NO_DATA', label: '⏳ Warming Up' };

    return {
        year, month, monthTitle, isCurrent,
        displayName: getUserDisplayName(viewedUser),
        isSelf: loggedInUser === viewedUser,
        workH, choreH, workoutH, monthlyPoints, workLogCount: workLogs.length, activeDays,
        pointRate, targetCash, targetPts, maxCash, maxBonusPct,
        baseAllowance, breakdown, rawBreakdown, displayBreakdown, thermostat,
        partner, partnerName: getUserDisplayName(partner),
        spilloverSent, spilloverReceived, hasSpillover,
        personalCappedEarned, finalPayout,
        duoAllowance,
        duo: _receiptDuoMonthTotals(year, month)
    };
}

function renderPayoffReceipt() {
    const body = $('payoff-receipt-body');
    if (!body) return;

    const now = new Date();
    const year = payoffReceiptYear === null ? now.getFullYear() : payoffReceiptYear;
    const month = payoffReceiptMonth === null ? now.getMonth() : payoffReceiptMonth;
    const data = computePayoffReceiptData(year, month);

    // Keep the reader's scroll position: settlement snapshots re-render this
    // body while the modal is open.
    const scrollTop = body.scrollTop || 0;
    body.innerHTML = _buildPayoffReceiptHtml(data);
    if (scrollTop > 0) body.scrollTop = scrollTop;
    _renderPayoffReceiptPeriodControls(year, month, data);
    _renderPayoffReceiptSettlement(year, month);
}

/**
 * Syncs the compact period switcher with the statement on screen: the
 * `‹ Month Year ›` row, the month dropdown, and the date-range caption.
 * Months come from the logs already in memory — the current calendar month, the
 * month before it, every earlier month with logged work/chores, and any earlier
 * month already settled in the shared collection (newest first). A trailing ✓
 * marks the settled months.
 */
function _renderPayoffReceiptPeriodControls(year, month, data) {
    const activeKey = _receiptPeriodKey(year, month);
    const periods = getPayoffReceiptMonthOptions();

    // Guard: keep a matching option even if the chosen period is not in the
    // offered list, so the dropdown never silently shows a different month.
    const dropdown = periods.map(p => ({ key: p.key, year: p.year, month: p.month, label: p.label }));
    if (!dropdown.some(p => p.key === activeKey)) {
        dropdown.unshift({
            key: activeKey,
            year,
            month,
            label: (data && data.monthTitle) || _receiptPeriodLabel(year, month)
        });
    }

    const select = $('payoff-receipt-month-select');
    if (select) {
        // A trailing ✓ marks months already settled in the shared collection,
        // so paid vs. unpaid statements stay scannable at a glance.
        const markup = dropdown
            .map(p => {
                const paid = _receiptIsSettlementPaid(p.year, p.month);
                const label = paid ? `${p.label} ✓` : p.label;
                return `<option value="${p.key}">${escapeHtml(label)}</option>`;
            })
            .join('');
        // Only touch the DOM when the option set actually changed so an open
        // dropdown (and its focus) survives the periodic live refresh.
        if (select.innerHTML !== markup) select.innerHTML = markup;
        if (select.value !== activeKey) select.value = activeKey;
    }

    const rangeEl = $('payoff-receipt-month-range');
    if (rangeEl) rangeEl.innerText = _receiptMonthRangeLabel(year, month);

    // Oldest -> newest so the arrows read naturally: ‹ steps back, › steps on.
    const sequence = (periods.length ? periods : dropdown).slice().reverse();
    const index = sequence.findIndex(p => p.key === activeKey);
    const atOldest = index === -1 ? true : index <= 0;
    const atNewest = index === -1 ? true : index >= sequence.length - 1;

    const prevBtn = $('payoff-receipt-prev');
    if (prevBtn) {
        prevBtn.disabled = atOldest;
        prevBtn.setAttribute('aria-disabled', String(atOldest));
    }
    const nextBtn = $('payoff-receipt-next');
    if (nextBtn) {
        nextBtn.disabled = atNewest;
        nextBtn.setAttribute('aria-disabled', String(atNewest));
    }
}


function _receiptRowHtml(label, value, opts) {
    const o = opts || {};
    return `<div class="flex items-center justify-between gap-2">
        <span class="text-[11px] ${o.strong ? 'text-slate-200 font-bold' : 'text-slate-400'}">${label}</span>
        <span class="text-[11px] font-mono ${o.strong ? 'font-black' : 'font-bold'} ${o.tint || 'text-slate-100'} text-right whitespace-nowrap">${value}</span>
    </div>`;
}

function _buildPayoffReceiptHtml(d) {
    return `<div class="space-y-3.5 receipt-figures">
        ${_receiptHeaderHtml(d)}
        ${_receiptEarningsSectionHtml(d)}
        ${_receiptChoreSectionHtml(d)}
        ${_receiptTotalSectionHtml(d)}
        ${_receiptHabitDuoSectionHtml(d)}
        <div class="text-center text-[9px] font-mono text-slate-500 pt-1">Issued by Aureum • ${d.isCurrent ? 'Month in progress' : 'Closed statement'}</div>
    </div>`;
}

function _receiptHeaderHtml(d) {
    return `<div class="text-center space-y-1 pb-1">
        <div class="text-[10px] font-black uppercase tracking-[0.28em] text-amber-300">Aureum Monthly Statement</div>
        <div class="text-xl sm:text-2xl font-black text-slate-100">${escapeHtml(d.monthTitle)}</div>
        <div class="text-[11px] font-mono text-slate-400">Prepared for ${escapeHtml(d.displayName)}${d.isSelf ? '' : ' · Read-only'}</div>
    </div>`;
}

function _receiptEarningsSectionHtml(d) {
    const b = d.displayBreakdown || d.breakdown;
    return `<section class="pt-3 receipt-dashed space-y-1.5">
        <div class="text-[9px] font-black uppercase tracking-widest text-slate-500">Work &amp; Base Earnings</div>
        ${_receiptRowHtml('Total Work Hours', _receiptHours(d.workH))}
        ${_receiptRowHtml('Logged Shifts', String(d.workLogCount))}
        ${_receiptRowHtml('Base Rate', `฿${d.pointRate.toFixed(2)} / pt`)}
        ${_receiptRowHtml('Earned Points', `${formatHours(d.monthlyPoints)} pts`)}
        ${_receiptRowHtml('Base Work Allowance', _receiptMoney(b.baseAllowance), { strong: true })}
    </section>`;
}


function _receiptChoreSectionHtml(d) {
    const cm = d.displayBreakdown || d.breakdown;
    const bonusTint = cm.choreBonusAmount > 0 ? 'text-emerald-400' : 'text-slate-400';
    const capNote = cm.payoutCapped
        ? `<p class="text-[10px] text-amber-300/90 leading-snug">Capped at the monthly limit ${_receiptMoney(cm.monthlyAllowanceLimit)} (target × max bonus cap).</p>`
        : '';
    return `<section class="pt-3 receipt-dashed space-y-1.5">
        <div class="flex items-center justify-between gap-2">
            <span class="text-[9px] font-black uppercase tracking-widest text-slate-500">Chore Multiplier Breakdown</span>
            <span class="text-[9px] font-mono text-slate-500">×${cm.multiplier.toFixed(2)}</span>
        </div>
        ${_receiptRowHtml('Total Chore Hours', _receiptHours(d.choreH))}
        ${_receiptRowHtml('Unlocked Tier', `${cm.tierLabel}${cm.isMaxTier ? ' · MAX' : ''}`)}
        ${_receiptRowHtml('Multiplier Percentage', `+${cm.bonusPercent}`)}
        ${_receiptRowHtml('Retroactive Chore Bonus', `+${_receiptMoney(cm.choreBonusAmount)}`, { strong: true, tint: bonusTint })}
        ${capNote}
    </section>`;
}

function _receiptTotalSectionHtml(d) {
    const sent = Number(d.spilloverSent) || 0;
    const received = Number(d.spilloverReceived) || 0;
    const finalPayout = Number.isFinite(d.finalPayout) ? d.finalPayout : d.breakdown.finalMonthlyAllowance;

    // Default statement: unchanged, clutter-free grand total.
    if (sent <= 0 && received <= 0) {
        return `<section class="pt-3 receipt-dashed">
        <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-black uppercase tracking-widest text-slate-400">Grand Total</span>
            <span class="text-[9px] font-mono text-slate-500">Base + Retroactive Bonus</span>
        </div>
        <div class="flex items-end justify-between gap-2 mt-1">
            <span class="text-xs font-bold text-slate-300">Final Allowance Payout</span>
            <span class="text-2xl font-black font-mono text-emerald-300">${_receiptMoney(finalPayout)}</span>
        </div>
        <div class="text-[9px] font-mono text-slate-500 mt-0.5">Target ${_receiptMoney(d.targetCash)} · Cap ${_receiptMoney(d.maxCash)}</div>
    </section>`;
    }

    // Co-Op Spillover statement: personal subtotal + the one active transfer.
    const partnerName = escapeHtml(d.partnerName || d.partner || 'partner');
    const spillRows = [];
    if (sent > 0) {
        const uncapped = d.rawBreakdown && Number.isFinite(d.rawBreakdown.finalMonthlyAllowance)
            ? d.rawBreakdown.finalMonthlyAllowance
            : (Number(d.personalCappedEarned) || 0) + sent;
        spillRows.push(_receiptRowHtml('Personal Allowance Subtotal (Uncapped)', _receiptMoney2(uncapped), { strong: true }));
        spillRows.push(`<p class="text-[9px] font-mono text-amber-300/90 leading-snug">Personal Cap Reached · excess flows to ${partnerName}</p>`);
        spillRows.push(_receiptRowHtml(`Co-Op Spillover Sent (${partnerName})`, `-${_receiptMoney2(sent)}`, { tint: 'text-amber-300' }));
    } else {
        spillRows.push(_receiptRowHtml('Personal Allowance Subtotal', _receiptMoney(d.personalCappedEarned)));
        spillRows.push(_receiptRowHtml(`Co-Op Spillover Received (${partnerName})`, `+${_receiptMoney2(received)}`, { tint: 'text-emerald-400' }));
    }

    return `<section class="pt-3 receipt-dashed">
        <div class="flex items-center justify-between gap-2">
            <span class="text-[10px] font-black uppercase tracking-widest text-slate-400">Grand Total</span>
            <span class="text-[9px] font-mono text-slate-500">Base + Bonus + Co-Op</span>
        </div>
        <div class="space-y-1 mt-1">${spillRows.join('')}</div>
        <div class="flex items-end justify-between gap-2 mt-1">
            <span class="text-xs font-bold text-slate-300">Final Allowance Payout</span>
            <span class="text-2xl font-black font-mono text-emerald-300">${_receiptMoney2(finalPayout)}</span>
        </div>
        <div class="text-[9px] font-mono text-slate-500 mt-0.5">Target ${_receiptMoney(d.targetCash)} · Cap ${_receiptMoney(d.maxCash)}</div>
    </section>`;
}

function _receiptHabitDuoSectionHtml(d) {
    const t = d.thermostat || {};
    const badge = typeof getThermostatBadgeClasses === 'function'
        ? getThermostatBadgeClasses(t.state)
        : 'bg-slate-800 text-slate-300 border-slate-700';
    const duo = d.duo || {
        North: { workH: 0, choreH: 0 }, Cream: { workH: 0, choreH: 0 },
        workH: 0, choreH: 0
    };
    return `<section class="pt-3 receipt-dashed space-y-1.5">
        <div class="text-[9px] font-black uppercase tracking-widest text-slate-500">Habit &amp; Duo Snapshot</div>
        <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] text-slate-400">Habit Thermostat</span>
            <span class="text-[10px] font-black px-2 py-0.5 rounded-full border whitespace-nowrap ${badge}">${escapeHtml(t.label || '—')}</span>
        </div>
        ${_receiptRowHtml('Active Days', String(d.activeDays))}
        ${_receiptRowHtml('Workout Hours', _receiptHours(d.workoutH))}
        <div class="pt-2 mt-1 receipt-dashed">
            <div class="text-[9px] font-black uppercase tracking-widest text-slate-500">Duo Household Total</div>
            <div class="grid grid-cols-2 gap-2 mt-1.5">
                <div class="p-2 rounded-lg bg-slate-900/70 border border-slate-800">
                    <div class="text-[8px] uppercase tracking-wider font-extrabold text-slate-500">Combined Work</div>
                    <div class="text-sm font-black font-mono text-amber-300">${_receiptHours(duo.workH)}</div>
                </div>
                <div class="p-2 rounded-lg bg-slate-900/70 border border-slate-800">
                    <div class="text-[8px] uppercase tracking-wider font-extrabold text-slate-500">Combined Chores</div>
                    <div class="text-sm font-black font-mono text-sky-300">${_receiptHours(duo.choreH)}</div>
                </div>
            </div>
            <div class="grid grid-cols-2 gap-2 mt-1.5">${_receiptPartnerBreakdownHtml(d)}</div>
        </div>
    </section>`;
}

/**
 * Both partners' statement figures for the selected month: work + chore hours,
 * the earned chore tier multiplier, the personal cap, the active Co-Op
 * Spillover direction, and the final payout. Every number comes straight from
 * the shared duo allowance snapshot (no extra calculation).
 */
function _receiptPartnerBreakdownHtml(d) {
    const snapshot = d.duoAllowance || null;
    const duo = d.duo || {};
    return ['North', 'Cream'].map(userKey => {
        const entry = snapshot ? snapshot[userKey] : null;
        const hours = duo[userKey] || { workH: 0, choreH: 0 };
        const workH = entry && Number.isFinite(entry.workHours) ? entry.workHours : hours.workH;
        const choreH = entry && Number.isFinite(entry.choreHours) ? entry.choreHours : hours.choreH;
        const tier = entry
            ? `${entry.tierLabel} · ×${Number(entry.multiplier || 1).toFixed(2)}`
            : '—';
        const cap = entry && Number.isFinite(entry.personalCeiling) ? _receiptMoney(entry.personalCeiling) : '—';
        const sent = entry ? (Number(entry.spilloverSent) || 0) : 0;
        const received = entry ? (Number(entry.spilloverReceived) || 0) : 0;
        let spill = '—';
        let spillTint = 'text-slate-500';
        if (sent > 0) {
            spill = `−${_receiptMoney2(sent)} sent`;
            spillTint = 'text-amber-300';
        } else if (received > 0) {
            spill = `+${_receiptMoney2(received)} received`;
            spillTint = 'text-emerald-400';
        } else if (entry) {
            spill = 'No Co-Op transfer';
        }
        const payout = entry && Number.isFinite(entry.finalPayout) ? _receiptMoney(entry.finalPayout) : '—';
        const isViewer = userKey === viewedUser;
        return `<div class="p-2 rounded-lg bg-slate-900/70 border border-slate-800">
            <div class="flex items-center justify-between gap-1">
                <span class="text-[8px] uppercase tracking-wider font-extrabold ${isViewer ? 'text-amber-300' : 'text-slate-400'}">${escapeHtml(getUserDisplayName(userKey))}</span>
                <span class="text-[10px] font-black font-mono text-emerald-300">${payout}</span>
            </div>
            <div class="text-[9px] font-mono text-slate-400 mt-0.5">${_receiptHours(workH)} work · ${_receiptHours(choreH)} chores</div>
            <div class="text-[9px] font-mono text-sky-300">${escapeHtml(tier)}</div>
            <div class="text-[9px] font-mono text-slate-500">Cap ${cap}</div>
            <div class="text-[9px] font-mono ${spillTint}">${escapeHtml(spill)}</div>
        </div>`;
    }).join('');
}
