// ============================================================================
// AUREUM — Housekeeping & Hardening Regression Tests
// ============================================================================
// Pins the invariants that are easy to lose in a refactor:
//   * firestore.rules is committed and is the documented source of truth
//   * the Relics write is awaited so a rejected write cannot leak a rejection
//   * a background auth token refresh never yanks the operator out of spectator
//     mode
//   * one cache-bust version across index.html, package.json, and README.md
// ============================================================================

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

const ALLOWED_UIDS = ['ioxjbBLDH0NDLDWVoYCjq8p3PYU2', 'GS4Y81xQ5MfKxt4HJelHPF6NC5s1'];
const GUARDED_PATHS = [
    'logs/{logId}',
    'settings/{userId}',
    'activity_feed/{docId}',
    'skillDomains/{domainId}',
    'skillNodes/{nodeId}'
];

test('firestore.rules ships the deployed v2 ruleset', () => {
    const rules = read('firestore.rules');
    assert.match(rules, /^rules_version = '2';/m, 'v2 rules syntax');
    assert.match(rules, /service cloud\.firestore\s*\{/, 'targets cloud.firestore');
    assert.match(rules, /match \/databases\/\{database\}\/documents\s*\{/, 'root document match');

    assert.match(rules, /function isAllowedUser\(\)\s*\{/, 'the isAllowedUser() helper exists');
    assert.match(rules, /request\.auth != null/, 'sign-in is required');
    ALLOWED_UIDS.forEach(uid => {
        assert.ok(rules.includes(uid), `${uid} must be allowed`);
    });
});

test('every collection the app touches is granted through isAllowedUser()', () => {
    const rules = read('firestore.rules');
    GUARDED_PATHS.forEach(pathPattern => {
        const escaped = pathPattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const block = new RegExp(`match\\s+/${escaped}\\s*\\{[\\s\\S]{0,200}?\\}`);
        const match = rules.match(block);
        assert.ok(match, `match /${pathPattern} must exist`);
        assert.match(match[0], /allow read,\s*write:\s*if isAllowedUser\(\);/,
            `/${pathPattern} must allow read, write via isAllowedUser()`);
    });
});

test('README points at firestore.rules as the source of truth', () => {
    const readme = read('README.md');
    assert.ok(readme.includes('firestore.rules'), 'the rules file is referenced');
    assert.match(readme, /source of truth/i, 'it is called out as the source of truth');
});

test('the Relics write is awaited inside its try/catch', () => {
    const source = read('js/badges.js');
    assert.match(source, /async function evaluateBadges\(/, 'evaluateBadges is async');
    assert.match(source, /try\s*\{\s*await\s+db\.collection\('settings'\)\.doc\(loggedInUser\)\.set\(/,
        'the settings write is awaited so failures reach the catch');
});

test('a token refresh cannot reset the spectated seat', () => {
    const source = read('js/app.js');
    assert.match(source, /const previousUid=currentUserUid;/, 'the previous session is remembered');
    assert.match(source, /if\(isFirstSignIn\|\|isAccountChange\|\|!hasValidSpectatorSeat\)viewedUser=loggedInUser;/,
        'viewedUser is only reset on first sign-in or an account change');
    assert.equal((source.match(/viewedUser=loggedInUser/g) || []).length, 1,
        'only the guarded assignment may set viewedUser from loggedInUser');
});

test('one cache-bust version across index.html, package.json, and README.md', () => {
    const html = read('index.html');
    const pkg = JSON.parse(read('package.json'));
    const readme = read('README.md');

    const versions = [...html.matchAll(/[?&]v=([\w.-]+)/g)].map(match => match[1]);
    assert.ok(versions.length >= 20, 'every local asset is cache-busted');
    const unique = [...new Set(versions)];
    assert.equal(unique.length, 1, `one version for every asset, got ${unique.join(', ')}`);
    assert.equal(pkg.version, unique[0], 'package.json carries the same version');
    assert.ok(readme.includes(`currently \`${unique[0]}\``), 'README documents the same version');
});

test('the retired daily work cap leaves no UI, settings or state hooks behind', () => {
    const html = read('index.html');
    const settings = read('js/settings.js');
    const state = read('js/state.js');
    const ledger = read('js/ledger.js');
    const badges = read('js/badges.js');
    const effects = read('js/effects.js');

    // No cap card, bar, countdown, course-yield pill or Quick-Log warning.
    [
        'daily-cap-status',
        'daily-bar',
        'milestone-2h-badge',
        'work-form-softcap-notice',
        'allowance-yield-pill',
        'setting-daily-soft-cap',
        'Work Cap',
        'Daily Soft Cap',
        'remaining today',
        'soft cap'
    ].forEach(token => {
        assert.ok(!html.toLowerCase().includes(token.toLowerCase()), `index.html must not render "${token}"`);
    });

    // Forge no longer reads, writes or resets the retired setting.
    assert.ok(!settings.includes('dailySoftCap'), 'Forge settings never touch dailySoftCap');
    assert.ok(!/dailySoftCap\s*:/.test(state), 'no default daily-cap state is seeded');
    assert.ok(!ledger.includes('dailySoftCap'), 'points math no longer consults a daily cap');
    assert.ok(!badges.includes('dailySoftCap'), 'no relic keyed to the retired cap');
    assert.ok(!effects.includes('dailySoftCap'), 'avatar glow no longer reads the cap');

    // Old documents stay readable: the legacy field is tolerated, never required.
    assert.match(read('js/app.js'), /delete userSettings\.dailySoftCap;/, 'the legacy field is dropped on merge');
});
