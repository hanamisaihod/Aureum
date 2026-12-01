// ============================================================================
// AUREUM — Central Firestore Store, Single-Listener Registry & Read Budget
// ============================================================================
// Every view (Duo HUD, Horizon, Payoff Receipt, Habit Thermostat, Chronicle,
// Ledger, Guild feed, Constellation) renders from this shared in-memory cache.
//
// Nothing else in the app is allowed to open its own Firestore query: re-running
// a `logs` query after unsubscribing re-reads every historical document, which
// is what turned a normal boot into a six-figure read spike.
//
//   logs         -> at most ONE listener (whole collection, both partners)
//   settings/{u} -> at most ONE listener per user document (shared by modules)
//   activity_feed-> at most ONE listener (guild reactions + receipts)
//   skillDomains / skillNodes -> only while Constellation is enabled
// ============================================================================

const AUREUM_READ_WARN_THRESHOLD = 2000;

// Delivered-document counter used as the billing proxy for this session.
// `docsRead` counts documents the server actually delivered; `cachedDocs` counts
// documents served straight from the persistent IndexedDB cache (0 billed reads).
const AureumFirestoreStats = {
    docsRead: 0,
    cachedDocs: 0,
    snapshots: 0,
    attaches: 0,
    byCollection: {},
    warned: false,
    startedAt: Date.now()
};

let _aureumReadSummaryTimer = null;

/**
 * Records documents delivered by a snapshot/query callback and keeps the
 * console summary debounced to a single clean line per burst.
 * @param {number} count
 * @param {string} collectionName
 * @param {boolean} [fromCache] true when the snapshot was served from disk cache
 * @returns {number} the sanitized count that was added
 */
function aureumCountDocsRead(count, collectionName, fromCache) {
    const n = parseInt(count, 10);
    if (!Number.isFinite(n) || n <= 0) return 0;
    const label = collectionName || 'unknown';
    aureumScheduleReadSummary();
    if (fromCache) {
        AureumFirestoreStats.cachedDocs += n;
        AureumFirestoreStats.byCollection[`${label} (cache)`] =
            (AureumFirestoreStats.byCollection[`${label} (cache)`] || 0) + n;
        return 0;
    }
    AureumFirestoreStats.docsRead += n;
    AureumFirestoreStats.snapshots += 1;
    AureumFirestoreStats.byCollection[label] = (AureumFirestoreStats.byCollection[label] || 0) + n;
    if (!AureumFirestoreStats.warned && AureumFirestoreStats.docsRead > AUREUM_READ_WARN_THRESHOLD) {
        AureumFirestoreStats.warned = true;
        try {
            console.warn(`[Aureum Firestore] Read budget exceeded: ${AureumFirestoreStats.docsRead} docs this session (limit ${AUREUM_READ_WARN_THRESHOLD}). `
                + `A collection is being re-subscribed — check AureumStore listeners. (${aureumReadBreakdown()})`);
        } catch (e) {}
    }
    return n;
}

/** `logs 412 · settings 4 · activity_feed 2` — heaviest first. */
function aureumReadBreakdown() {
    const counts = AureumFirestoreStats.byCollection;
    return Object.keys(counts)
        .sort((a, b) => counts[b] - counts[a])
        .map(key => `${key} ${counts[key]}`)
        .join(' · ');
}

/** Prints the one-line session summary. */
function aureumLogReadSummary() {
    if (_aureumReadSummaryTimer) {
        try { clearTimeout(_aureumReadSummaryTimer); } catch (e) {}
        _aureumReadSummaryTimer = null;
    }
    const breakdown = aureumReadBreakdown();
    const cacheNote = AureumFirestoreStats.cachedDocs > 0
        ? ` · ${AureumFirestoreStats.cachedDocs} served from local cache`
        : '';
    try {
        console.info(`[Aureum Firestore] Total docs read this session: ${AureumFirestoreStats.docsRead}`
            + (breakdown ? ` (${breakdown} · ${AureumFirestoreStats.attaches} listener attaches${cacheNote})` : ''));
    } catch (e) {}
    return AureumFirestoreStats.docsRead;
}

function aureumScheduleReadSummary() {
    if (typeof setTimeout !== 'function') return;
    if (_aureumReadSummaryTimer) {
        try { clearTimeout(_aureumReadSummaryTimer); } catch (e) {}
    }
    _aureumReadSummaryTimer = setTimeout(aureumLogReadSummary, 1200);
}

/** Resets the counter (used by teardown and by manual debugging). */
function aureumResetReadStats() {
    AureumFirestoreStats.docsRead = 0;
    AureumFirestoreStats.cachedDocs = 0;
    AureumFirestoreStats.snapshots = 0;
    AureumFirestoreStats.attaches = 0;
    AureumFirestoreStats.byCollection = {};
    AureumFirestoreStats.warned = false;
    AureumFirestoreStats.startedAt = Date.now();
}

if (typeof window !== 'undefined') {
    window.AureumFirestoreStats = AureumFirestoreStats;
    window.aureumLogReadSummary = aureumLogReadSummary;
    window.aureumResetReadStats = aureumResetReadStats;
}

/**
 * Resolves once Firestore's persistent IndexedDB cache is ready (js/config.js).
 * Attaching a listener before that resolves would throw "already been started",
 * so every subscription waits on this promise first.
 */
function aureumFirestoreReady() {
    try {
        if (typeof firestoreReady !== 'undefined' && firestoreReady && typeof firestoreReady.then === 'function') {
            return Promise.resolve(firestoreReady).catch(() => false);
        }
    } catch (e) {}
    return Promise.resolve(false);
}

// ============================================================================
// THE SHARED STORE
// ============================================================================
// Consumers register a callback (keyed by a per-module id) and never touch the
// network themselves. `ensure*()` is idempotent: it unsubscribes any previous
// listener before attaching, so a repeated call can never double the reads.
// ============================================================================

const AureumStore = {
    logs: {
        docs: [],
        byUser: { North: [], Cream: [] },
        byId: new Map(),
        todayHours: { North: 0, Cream: 0 },
        ready: false,
        error: null,
        lastSyncAt: 0,
        unsub: null,
        attachPromise: null
    },
    settings: {
        data: { North: null, Cream: null },
        unsub: {},
        attachPromise: {},
        consumers: {},
        errorConsumers: {}
    },
    activityFeed: {
        data: null,
        exists: false,
        error: null,
        unsub: null,
        attachPromise: null,
        consumers: {},
        errorConsumers: {}
    },
    logConsumers: {},

    // ------------------------------------------------------------------ logs
    /**
     * Registers (or replaces) a `logs` cache consumer. Re-registering the same
     * id is free — it never adds a second listener.
     * @param {string} id unique per module role, e.g. 'app:user-data'
     * @param {Function} cb invoked with (logs, byUser, todayHours)
     * @returns {Function} unregister
     */
    onLogs(id, cb) {
        if (!id || typeof cb !== 'function') return () => {};
        this.logConsumers[id] = cb;
        return () => {
            if (this.logConsumers[id] === cb) delete this.logConsumers[id];
        };
    },

    offLogs(id) {
        if (id) delete this.logConsumers[id];
    },

    /** Attaches the single `logs` listener once per session. */
    ensureLogs() {
        if (!this.logs.attachPromise) {
            this.logs.attachPromise = aureumFirestoreReady().then(() => {
                this._attachLogs();
                return true;
            }).catch(() => {
                this.logs.attachPromise = null;
                return false;
            });
        }
        return this.logs.attachPromise;
    },

    _attachLogs() {
        const state = this.logs;
        // Never stack listeners: drop the previous one first.
        if (typeof state.unsub === 'function') {
            try { state.unsub(); } catch (e) {}
        }
        state.unsub = null;
        if (typeof db === 'undefined' || !db || typeof db.collection !== 'function') {
            state.error = 'unavailable';
            return;
        }
        try {
            AureumFirestoreStats.attaches += 1;
            state.unsub = db.collection('logs').onSnapshot(snapshot => {
                const docs = [];
                snapshot.forEach(docSnap => {
                    const data = docSnap.data() || {};
                    data.id = docSnap.id;
                    docs.push(data);
                });
                aureumCountDocsRead(docs.length, 'logs', !!(snapshot && snapshot.metadata && snapshot.metadata.fromCache));
                this._applyLogs(docs);
            }, err => {
                state.error = err;
                try {
                    console.error('[Aureum Firestore] logs listener failed:',
                        (err && err.code) ? err.code : err);
                } catch (e) {}
            });
        } catch (e) {
            state.error = e;
            state.unsub = null;
        }
    },

    /** Splits the shared cache into the per-user arrays every view already reads. */
    _applyLogs(docs) {
        const state = this.logs;
        const byUser = { North: [], Cream: [] };
        const byId = new Map();
        const startToday = new Date();
        startToday.setHours(0, 0, 0, 0);
        const todayHours = { North: 0, Cream: 0 };

        for (let i = 0; i < docs.length; i++) {
            const log = docs[i];
            if (!log) continue;
            byId.set(String(log.id), log);
            const user = log.user === 'Cream' ? 'Cream' : (log.user === 'North' ? 'North' : null);
            if (!user) continue;
            byUser[user].push(log);
            if (log.type === 'work') {
                const d = getLogDate(log);
                if (d && !isNaN(d.getTime()) && d >= startToday) {
                    todayHours[user] += (parseFloat(log.hours) || 0);
                }
            }
        }
        ['North', 'Cream'].forEach(u => {
            byUser[u].sort((a, b) => getLogDate(b).getTime() - getLogDate(a).getTime());
        });

        state.docs = docs;
        state.byId = byId;
        state.byUser = byUser;
        state.todayHours = todayHours;
        state.ready = true;
        state.error = null;
        state.lastSyncAt = Date.now();

        this._publishLogGlobals();
        this._dispatchLogs();
    },

    /** Mirrors the cache into the legacy globals the pure renderers read. */
    _publishLogGlobals() {
        try {
            globalAllLogsCache = this.logs.docs;
        } catch (e) {}
        try {
            if (duoPresenceData) {
                ['North', 'Cream'].forEach(u => {
                    if (!duoPresenceData[u]) duoPresenceData[u] = { settings: {}, hoursToday: 0, logs: [] };
                    duoPresenceData[u].logs = this.logs.byUser[u];
                    duoPresenceData[u].hoursToday = this.logs.todayHours[u];
                });
            }
        } catch (e) {}
        this.refreshUserSlices();
    },

    /**
     * Re-derives the viewed user's slice (`currentRawLogsCache`). Call after a
     * user switch — it is pure memory work, never a query.
     */
    refreshUserSlices() {
        const user = (typeof viewedUser !== 'undefined' && viewedUser) ? viewedUser : 'North';
        const slice = this.logs.byUser[user] || [];
        try { currentRawLogsCache = slice; } catch (e) {}
        try { currentTodayHoursLogged = this.logs.todayHours[user] || 0; } catch (e) {}
        return slice;
    },

    logsForUser(user) {
        const key = user || viewedUser;
        return this.logs.byUser[key] || [];
    },

    _dispatchLogs() {
        const ids = Object.keys(this.logConsumers);
        for (let i = 0; i < ids.length; i++) {
            const cb = this.logConsumers[ids[i]];
            if (typeof cb !== 'function') continue;
            try {
                cb(this.logs.docs, this.logs.byUser, this.logs.todayHours);
            } catch (e) {
                try { console.error(`[Aureum Store] logs consumer "${ids[i]}" failed:`, e); } catch (e2) {}
            }
        }
    },

    // -------------------------------------------------------------- settings
    /**
     * Registers a consumer on `settings/{user}`. The document keeps exactly ONE
     * listener no matter how many modules subscribe (Duo HUD, the viewed-user
     * realtime settings listener, the Pomodoro spectator all share it).
     *
     * @param {string} user 'North' | 'Cream'
     * @param {string} id unique consumer id, e.g. 'app:duo-North'
     * @param {Function} cb (data, exists) => void
     * @param {Function} [errCb] (error) => void
     */
    onSettings(user, id, cb, errCb) {
        if (!user || !id || typeof cb !== 'function') return () => {};
        const state = this.settings;
        // Ids are unique per module role, so a user switch can never leave a
        // stale consumer attached to the previous partner's document.
        Object.keys(state.consumers).forEach(u => {
            if (u !== user && state.consumers[u] && state.consumers[u][id]) delete state.consumers[u][id];
        });
        state.consumers[user] = state.consumers[user] || {};
        state.consumers[user][id] = cb;
        state.errorConsumers[`${user}:${id}`] = typeof errCb === 'function' ? errCb : null;

        this.ensureSettingsDoc(user);
        // Paint immediately from the shared cache when it is already warm.
        if (state.data[user]) {
            try { cb(state.data[user], true); } catch (e) {}
        }
        return () => {
            if (state.consumers[user] && state.consumers[user][id] === cb) delete state.consumers[user][id];
            delete state.errorConsumers[`${user}:${id}`];
        };
    },

    offSettings(user, id) {
        if (!user || !id) return;
        if (this.settings.consumers[user]) delete this.settings.consumers[user][id];
        delete this.settings.errorConsumers[`${user}:${id}`];
    },

    /** Attaches the single listener for one settings document. */
    ensureSettingsDoc(user) {
        if (!user) return Promise.resolve(false);
        const state = this.settings;
        if (state.attachPromise[user]) return state.attachPromise[user];
        state.attachPromise[user] = aureumFirestoreReady().then(() => {
            this._attachSettingsDoc(user);
            return true;
        }).catch(() => {
            state.attachPromise[user] = null;
            return false;
        });
        return state.attachPromise[user];
    },

    _attachSettingsDoc(user) {
        const state = this.settings;
        if (typeof state.unsub[user] === 'function') {
            try { state.unsub[user](); } catch (e) {}
        }
        state.unsub[user] = null;
        if (typeof db === 'undefined' || !db || typeof db.collection !== 'function') return;
        try {
            AureumFirestoreStats.attaches += 1;
            state.unsub[user] = db.collection('settings').doc(user).onSnapshot(docSnap => {
                const exists = !!(docSnap && docSnap.exists);
                const data = exists ? (docSnap.data() || {}) : {};
                aureumCountDocsRead(exists ? 1 : 0, 'settings', !!(docSnap && docSnap.metadata && docSnap.metadata.fromCache));
                state.data[user] = data;
                try {
                    if (typeof duoPresenceData !== 'undefined' && duoPresenceData && duoPresenceData[user]) {
                        duoPresenceData[user].settings = { ...(duoPresenceData[user].settings || {}), ...data };
                    }
                } catch (e) {}
                this._dispatchSettings(user, data, exists);
            }, err => {
                try {
                    console.error(`[Aureum Firestore] settings/${user} listener failed:`,
                        (err && err.code) ? err.code : err);
                } catch (e) {}
                this._dispatchSettingsError(user, err);
            });
        } catch (e) {
            state.unsub[user] = null;
        }
    },

    _dispatchSettings(user, data, exists) {
        const consumers = this.settings.consumers[user] || {};
        Object.keys(consumers).forEach(id => {
            const cb = consumers[id];
            if (typeof cb !== 'function') return;
            try {
                cb(data, exists);
            } catch (e) {
                try { console.error(`[Aureum Store] settings consumer "${user}:${id}" failed:`, e); } catch (e2) {}
            }
        });
    },

    _dispatchSettingsError(user, err) {
        const consumers = this.settings.consumers[user] || {};
        Object.keys(consumers).forEach(id => {
            const errCb = this.settings.errorConsumers[`${user}:${id}`];
            if (typeof errCb !== 'function') return;
            try { errCb(err); } catch (e) {}
        });
    },

    // ---------------------------------------------------------- activity feed
    /**
     * Registers a consumer on the shared `activity_feed/latest` document. The
     * guild ticker (reactions) and the Payoff Receipt (settlements) both live in
     * that one doc, so they share one listener instead of opening two.
     */
    onActivityFeed(id, cb, errCb) {
        if (!id || typeof cb !== 'function') return () => {};
        const state = this.activityFeed;
        state.consumers[id] = cb;
        state.errorConsumers[id] = typeof errCb === 'function' ? errCb : null;
        this.ensureActivityFeed();
        if (state.data || state.exists) {
            try { cb(state.data, state.exists); } catch (e) {}
        }
        return () => {
            if (state.consumers[id] === cb) delete state.consumers[id];
            delete state.errorConsumers[id];
        };
    },

    offActivityFeed(id) {
        if (!id) return;
        delete this.activityFeed.consumers[id];
        delete this.activityFeed.errorConsumers[id];
    },

    ensureActivityFeed() {
        if (!this.activityFeed.attachPromise) {
            this.activityFeed.attachPromise = aureumFirestoreReady().then(() => {
                this._attachActivityFeed();
                return true;
            }).catch(() => {
                this.activityFeed.attachPromise = null;
                return false;
            });
        }
        return this.activityFeed.attachPromise;
    },

    _attachActivityFeed() {
        const state = this.activityFeed;
        if (typeof state.unsub === 'function') {
            try { state.unsub(); } catch (e) {}
        }
        state.unsub = null;
        if (typeof db === 'undefined' || !db || typeof db.collection !== 'function') return;
        try {
            AureumFirestoreStats.attaches += 1;
            state.unsub = db.collection('activity_feed').doc('latest').onSnapshot(docSnap => {
                const exists = !!(docSnap && docSnap.exists);
                const data = exists ? (docSnap.data() || {}) : null;
                aureumCountDocsRead(exists ? 1 : 0, 'activity_feed', !!(docSnap && docSnap.metadata && docSnap.metadata.fromCache));
                state.data = data;
                state.exists = exists;
                state.error = null;
                this._dispatchActivityFeed(data, exists);
            }, err => {
                state.error = err;
                try {
                    console.error('[Aureum Firestore] activity_feed/latest listener failed:',
                        (err && err.code) ? err.code : err);
                } catch (e) {}
                Object.keys(state.errorConsumers).forEach(id => {
                    const errCb = state.errorConsumers[id];
                    if (typeof errCb === 'function') { try { errCb(err); } catch (e2) {} }
                });
            });
        } catch (e) {
            state.unsub = null;
        }
    },

    _dispatchActivityFeed(data, exists) {
        const ids = Object.keys(this.activityFeed.consumers);
        for (let i = 0; i < ids.length; i++) {
            const cb = this.activityFeed.consumers[ids[i]];
            if (typeof cb !== 'function') continue;
            try {
                cb(data, exists);
            } catch (e) {
                try { console.error(`[Aureum Store] activity_feed consumer "${ids[i]}" failed:`, e); } catch (e2) {}
            }
        }
    },

    // ---------------------------------------------------------- diagnostics
    /** Session snapshot for the console / manual debugging. */
    stats() {
        return {
            docsRead: AureumFirestoreStats.docsRead,
            attaches: AureumFirestoreStats.attaches,
            byCollection: { ...AureumFirestoreStats.byCollection },
            logsReady: this.logs.ready,
            logsCount: this.logs.docs.length,
            settingsAttached: Object.keys(this.settings.unsub).filter(u => typeof this.settings.unsub[u] === 'function'),
            activityFeedAttached: typeof this.activityFeed.unsub === 'function'
        };
    },

    // -------------------------------------------------------------- session
    /**
     * Drops every listener (sign-out / hard reset) while keeping the in-memory
     * cache so the next sign-in paints instantly from IndexedDB.
     */
    teardownSession() {
        if (typeof this.logs.unsub === 'function') { try { this.logs.unsub(); } catch (e) {} }
        this.logs.unsub = null;
        this.logs.attachPromise = null;
        Object.keys(this.settings.unsub).forEach(user => {
            if (typeof this.settings.unsub[user] === 'function') {
                try { this.settings.unsub[user](); } catch (e) {}
            }
            this.settings.unsub[user] = null;
            this.settings.attachPromise[user] = null;
        });
        if (typeof this.activityFeed.unsub === 'function') { try { this.activityFeed.unsub(); } catch (e) {} }
        this.activityFeed.unsub = null;
        this.activityFeed.attachPromise = null;
        this.logConsumers = {};
        this.settings.consumers = {};
        this.settings.errorConsumers = {};
        this.activityFeed.consumers = {};
        this.activityFeed.errorConsumers = {};
        aureumLogReadSummary();
    }
};

if (typeof window !== 'undefined') {
    window.AureumStore = AureumStore;
}
