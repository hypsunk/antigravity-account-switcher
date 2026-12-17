import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  applyAccountOrder,
  compareAccountsByQuota,
  decryptAccountEnvelope,
  encryptAccountEnvelope,
  extractTierFromLoadCodeAssist,
  formatTier,
  getAccountOrder,
  getConfig,
  getHiddenAccounts,
  getLabels,
  getVerifiedTiers,
  listAccounts,
  loadStorageKey,
  parseQuotaFromCache,
  parseTimestampMs,
  readAccountRecord,
  readWindowsCredential,
  redactSecrets,
  resolveEffectiveWindowQuota,
  setAccountHidden,
  setAccountOrder,
  setConfig,
  setHiddenAccounts,
  setLabel,
  setVerifiedTier,
  sha256Hex,
  sortAccountsByDefaultQuota,
  writeAccountRecord,
} from '../sidecars/daemon/cockpit-store.mjs';
import {
  buildRelaunchJScript,
  buildRelaunchPsScript,
  deleteWindowsCredential,
  escapeForJScriptString,
  formatUtcRfc3339Micros,
  launchOutOfJobPowerShell,
  launchOutOfJobWScript,
  switchAccountNative,
  writeWindowsCredential,
} from '../sidecars/daemon/native-switcher.mjs';
import {
  AccountSwitcherDaemon,
  BINDING_NAME,
  CdpSession,
  RESOLVE_FN,
  UPDATE_FN,
  discoverActivePort,
  handleRpcRequest,
  isEligibleTarget,
} from '../sidecars/daemon/main.mjs';
import { refreshAllQuotasLive, syncAccountTiers } from '../sidecars/daemon/quota-refresher.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_DIR = path.resolve(__dirname, '..');
const DAEMON_DIR = path.join(PLUGIN_DIR, 'sidecars', 'daemon');

const results = [];

async function runCheck(name, fn) {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ name, ok: true, ms: Date.now() - started, detail: detail || '' });
    console.log(`[PASS] ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    const msg = redactSecrets(err?.stack || err?.message || String(err));
    results.push({ name, ok: false, ms: Date.now() - started, error: msg });
    console.error(`[FAIL] ${name} — ${msg}`);
  }
}

function createTempCockpitFixture(tmpRoot) {
  const cockpitDir = path.join(tmpRoot, 'cockpit_tools');
  const geminiDir = path.join(tmpRoot, 'gemini');
  const accountsDir = path.join(cockpitDir, 'accounts');
  const cacheDir = path.join(cockpitDir, 'cache', 'quota_api_v1_desktop', 'authorized');
  const usageMonitorDataDir = path.join(geminiDir, 'antigravity', 'sidecar_data', 'usage-monitor', 'panel', 'data');
  fs.mkdirSync(accountsDir, { recursive: true });
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.mkdirSync(usageMonitorDataDir, { recursive: true });

  const keyBuf = crypto.randomBytes(32);
  const keyPath = path.join(cockpitDir, 'secure-account-storage.key');
  fs.writeFileSync(keyPath, keyBuf.toString('base64'), 'utf8');

  const sqlitePath = path.join(cockpitDir, 'antigravity_accounts.sqlite');
  const db = new DatabaseSync(sqlitePath);
  db.exec(`
    CREATE TABLE summaries (
      source TEXT NOT NULL,
      position INTEGER NOT NULL,
      account_id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_used INTEGER NOT NULL,
      plan_type TEXT
    );
    CREATE TABLE account_index_state (
      singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
      state TEXT NOT NULL
    );
  `);

  const nowSec = Math.floor(Date.now() / 1000);
  const acc1 = {
    id: 'acc-alpha-001',
    email: 'alice.dev@example.com',
    disabled: false,
    last_used: nowSec - 100,
    token: {
      access_token: 'ya29.test-access-alpha',
      refresh_token: '1//test-refresh-alpha',
      expires_in: 3600,
      expiry_timestamp: nowSec + 3600, // > 900s skew -> should NOT refresh
      token_type: 'Bearer',
      email: 'alice.dev@example.com',
    },
    quota: {
      subscription_tier: 'g1-pro-tier',
    },
  };
  const acc2 = {
    id: 'acc-beta-002',
    email: 'beta.user@example.com',
    disabled: false,
    last_used: nowSec - 500,
    token: {
      access_token: 'ya29.test-access-beta-stale',
      refresh_token: '1//test-refresh-beta',
      expires_in: 3600,
      expiry_timestamp: nowSec + 300, // <= 900s skew -> MUST refresh
      token_type: 'Bearer',
      email: 'beta.user@example.com',
    },
    quota: {
      subscription_tier: 'g1-ultra-tier',
    },
  };

  const storeOpts = {
    cockpitDir,
    geminiDir,
    sqlitePath,
    keyPath,
    accountsDir,
    cacheDir,
    usageMonitorDataDir,
    currentAccountPath: path.join(cockpitDir, 'current_account.json'),
    labelsFile: path.join(geminiDir, 'config', 'antigravity-account-switcher-labels.json'),
    orderFile: path.join(geminiDir, 'config', 'antigravity-account-switcher-order.json'),
    hiddenFile: path.join(geminiDir, 'config', 'antigravity-account-switcher-hidden.json'),
    tiersFile: path.join(geminiDir, 'config', 'antigravity-account-switcher-tiers.json'),
    configFile: path.join(geminiDir, 'config', 'antigravity-account-switcher-config.json'),
  };

  writeAccountRecord(acc1.id, acc1, storeOpts);
  writeAccountRecord(acc2.id, acc2, storeOpts);

  const insertSum = db.prepare(
    'INSERT INTO summaries (source, position, account_id, email, created_at, last_used, plan_type) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  insertSum.run('antigravity', 0, acc1.id, acc1.email, nowSec - 1000, acc1.last_used, 'g1-pro-tier');
  insertSum.run('antigravity', 1, acc2.id, acc2.email, nowSec - 900, acc2.last_used, 'g1-ultra-tier');

  db.prepare('INSERT INTO account_index_state (singleton, state) VALUES (1, ?)').run(
    JSON.stringify({ source: 0, version: 1, current_id: acc1.id })
  );
  db.close();

  const writeQuotaCache = (email, frac5h, fracWeek, updatedAtSec) => {
    const hash = sha256Hex(email.trim().toLowerCase());
    const reset5h = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
    const resetWeek = new Date(Date.now() + 5 * 86400 * 1000).toISOString();
    fs.writeFileSync(
      path.join(cacheDir, `${hash}.json`),
      JSON.stringify({
        updatedAt: updatedAtSec,
        payload: {
          quota_summary: {
            groups: [
              {
                displayName: 'Gemini Pro',
                buckets: [
                  { window: '5h', remainingFraction: frac5h, resetTime: reset5h },
                  { window: 'weekly', remainingFraction: fracWeek, resetTime: resetWeek },
                ],
              },
            ],
          },
        },
      }),
      'utf8'
    );
  };
  writeQuotaCache(acc1.email, 0.859, 0.609, nowSec - 120);
  writeQuotaCache(acc2.email, 0.429, 0.919, nowSec - 30);

  return { storeOpts, keyBuf, acc1, acc2, nowSec };
}

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-switcher-qa-'));
  try {
    // 1. Syntax check + agy-node.cmd import compatibility
    await runCheck('1. Syntax check & agy-node.cmd compatibility', async () => {
      const files = ['main.mjs', 'cockpit-store.mjs', 'native-switcher.mjs', 'quota-refresher.mjs', 'ui-client.js'];
      for (const f of files) {
        const full = path.join(DAEMON_DIR, f);
        assert.ok(fs.existsSync(full), `Missing file: ${f}`);
        execFileSync(process.execPath, ['--check', full], { stdio: 'pipe' });
      }
      const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
      const agyNodeCmd = path.join(appData, 'Antigravity', 'bin', 'agy-node.cmd');
      assert.ok(fs.existsSync(agyNodeCmd), `Missing agy-node.cmd at ${agyNodeCmd}`);

      const storeUrl = pathToFileURL(path.join(DAEMON_DIR, 'cockpit-store.mjs')).href;
      const probeExpr = `import('node:sqlite').then(()=>import(${JSON.stringify(storeUrl)})).then(()=>console.log('AGY_NODE_OK'))`;
      const out = execFileSync('cmd.exe', ['/c', agyNodeCmd, '-e', probeExpr], {
        encoding: 'utf8',
        timeout: 15000,
      });
      assert.ok(out.includes('AGY_NODE_OK'), `agy-node.cmd failed import probe: ${out}`);
      return '5/5 files passed node --check; agy-node.cmd imported node:sqlite & cockpit-store.mjs';
    });

    // 2. Default email-prefix label + AES-256-GCM + label CRUD + zero leaks
    await runCheck('2. Email-prefix defaultLabel, AES-256-GCM, label CRUD & zero leaks', async () => {
      // Isolated fixture checks
      const { storeOpts, keyBuf, acc1, acc2 } = createTempCockpitFixture(path.join(tmpRoot, 'prefix-fixture'));
      let listed = await listAccounts({ ...storeOpts, skipCredRead: true });
      assert.equal(listed.accounts[0].defaultLabel, 'alice.dev');
      assert.equal(listed.accounts[0].label, 'alice.dev');
      assert.equal(listed.accounts[0].hasCustomLabel, false);
      assert.equal(listed.accounts[1].defaultLabel, 'beta.user');

      // Label override + rename + clear -> reverts to email prefix
      setLabel(acc1.id, '  Ana Hesap \n', storeOpts);
      listed = await listAccounts({ ...storeOpts, skipCredRead: true });
      assert.equal(listed.accounts[0].label, 'Ana Hesap');
      assert.equal(listed.accounts[0].hasCustomLabel, true);

      setLabel(acc1.id, '   ', storeOpts);
      listed = await listAccounts({ ...storeOpts, skipCredRead: true });
      assert.equal(listed.accounts[0].label, 'alice.dev');
      assert.equal(listed.accounts[0].hasCustomLabel, false);

      // AES-256-GCM envelope compatibility
      const env = encryptAccountEnvelope(acc2, keyBuf, 1700000000);
      assert.equal(env.algorithm, 'AES-256-GCM');
      assert.equal(Buffer.from(env.nonce, 'base64').length, 12);
      assert.deepEqual(decryptAccountEnvelope(env, keyBuf), acc2);
      const rec = readAccountRecord(acc2.id, storeOpts);
      assert.equal(rec.wasEncrypted, true);

      // Read-only against real .cockpit_tools
      const realRes = await listAccounts({
        labelsFile: path.join(tmpRoot, 'ro-labels.json'),
        configFile: path.join(tmpRoot, 'ro-config.json'),
      });
      assert.ok(realRes.accounts.length > 0, 'Expected >=1 real account');
      assert.ok(realRes.activeId, 'Expected real activeId');
      assert.ok(
        realRes.accounts.every((a) => typeof a.defaultLabel === 'string' && a.defaultLabel.length > 0 && !a.defaultLabel.includes('@')),
        'Every real account must have non-empty @-free defaultLabel'
      );
      const serialized = JSON.stringify(realRes);
      assert.equal(serialized.includes('@'), false, 'Leaked @ in listAccounts() output');
      for (const needle of ['access_token', 'refresh_token', 'id_token', 'ya29.', '1//', 'GOCSPX-']) {
        assert.equal(serialized.includes(needle), false, `Leaked secret marker ${needle}`);
      }
      const activeAcc = realRes.accounts.find((a) => a.isCurrent);
      return `alice.dev->alice.dev verified; ${realRes.accounts.length} real accounts (active="${activeAcc?.defaultLabel}"), 0 '@' & 0 tokens`;
    });

    // 3. Live 5h & 7d quota parity + history merge + cache fallback + native switch dry-run
    await runCheck('3. Live 5h/7d parity, history merge, truncation & switch dry-run', async () => {
      // A) Real live cli-status-snapshot.json parity
      const appDataGemini = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'usage-monitor', 'panel', 'data');
      const liveSnapPath = path.join(appDataGemini, 'cli-status-snapshot.json');
      assert.ok(fs.existsSync(liveSnapPath), 'Missing live cli-status-snapshot.json');
      const liveSnap = JSON.parse(fs.readFileSync(liveSnapPath, 'utf8'));
      const expected5h =
        typeof liveSnap.quotas.activePool.remainingPct === 'number'
          ? Math.round(liveSnap.quotas.activePool.remainingPct)
          : liveSnap.quotas.activePool.remainingIntPct;
      const expected7d =
        typeof liveSnap.quotas.activePool.weeklyRemainingPct === 'number'
          ? Math.round(liveSnap.quotas.activePool.weeklyRemainingPct)
          : liveSnap.quotas.activePool.weeklyRemainingIntPct ?? liveSnap.quotas.weekly?.remainingIntPct;
      assert.equal(typeof expected5h, 'number', 'Missing live activePool 5h pct');
      assert.equal(typeof expected7d, 'number', 'Missing live activePool 7d pct');

      const realRes = await listAccounts({
        labelsFile: path.join(tmpRoot, 'parity-labels.json'),
        configFile: path.join(tmpRoot, 'parity-config.json'),
      });
      const realActive = realRes.accounts.find((a) => a.isCurrent);
      assert.ok(realActive, 'No active account detected in real listAccounts()');
      const snapNowMs = Date.now();
      const snapDataMs = Number(liveSnap?.quotas?.meta?.fetchedAtMs) || Number(liveSnap?.updatedAtMs) || 0;
      const snapIsFresh =
        liveSnap?.quotas?.meta?.hasOfficialData !== false &&
        liveSnap?.quotas?.meta?.isStale !== true &&
        snapDataMs > 0 &&
        snapNowMs - snapDataMs <= 30 * 60 * 1000;
      if (snapIsFresh) {
        assert.equal(realActive.quota5h, expected5h, `5h mismatch: got ${realActive.quota5h}, expected ${expected5h}`);
        assert.equal(realActive.quotaWeekly, expected7d, `7d mismatch: got ${realActive.quotaWeekly}, expected ${expected7d}`);
      } else {
        assert.ok(
          realActive.quota5h === null || (typeof realActive.quota5h === 'number' && realActive.quota5h >= 0 && realActive.quota5h <= 100),
          `Invalid active 5h quota when snapshot stale: ${realActive.quota5h}`
        );
        assert.ok(
          realActive.quotaWeekly === null || (typeof realActive.quotaWeekly === 'number' && realActive.quotaWeekly >= 0 && realActive.quotaWeekly <= 100),
          `Invalid active 7d quota when snapshot stale: ${realActive.quotaWeekly}`
        );
      }

      // B) Isolated fixture: integer truncation + history vs cache timestamp merge + snapshot override
      const { storeOpts, acc1, acc2, nowSec } = createTempCockpitFixture(path.join(tmpRoot, 'quota-fixture'));
      // Cache for acc1 has 0.859 -> Math.floor(85.9) = 85 (not 86), 0.609 -> 60
      // History for acc1 is NEWER (nowSec - 10 vs cache nowSec - 120) -> 71 / 88
      // History for acc2 is OLDER (nowSec - 300 vs cache nowSec - 30) -> should keep cache 42 / 91
      fs.writeFileSync(
        path.join(storeOpts.usageMonitorDataDir, 'account_quota_history.json'),
        JSON.stringify({
          accounts: {
            [acc1.email]: {
              updatedAtMs: (nowSec - 10) * 1000,
              pools: {
                Gemini: {
                  reset5hMs: (nowSec + 3600) * 1000,
                  resetWeeklyMs: (nowSec + 86400) * 1000,
                  points: [[(nowSec - 10) * 1000, 71.9, 88.9]],
                },
              },
            },
            [acc2.email]: {
              updatedAtMs: (nowSec - 300) * 1000,
              pools: {
                Gemini: {
                  points: [[(nowSec - 300) * 1000, 11, 22]],
                },
              },
            },
          },
        }),
        'utf8'
      );

      let merged = await listAccounts({ ...storeOpts, nowMs: nowSec * 1000, skipCredRead: true });
      assert.equal(merged.accounts[0].quota5h, 71, 'Expected newer history 71% with floor truncation');
      assert.equal(merged.accounts[0].quotaWeekly, 88, 'Expected newer history 88% with floor truncation');
      assert.equal(merged.accounts[1].quota5h, 42, 'Expected newer cache 42% with floor truncation');
      assert.equal(merged.accounts[1].quotaWeekly, 91, 'Expected newer cache 91% with floor truncation');

      // Snapshot overrides active account (acc1) when fresh and >= last_switched_at
      fs.writeFileSync(
        path.join(storeOpts.usageMonitorDataDir, 'cli-status-snapshot.json'),
        JSON.stringify({
          updatedAtMs: nowSec * 1000,
          quotas: {
            meta: { hasOfficialData: true },
            activePool: {
              remainingIntPct: 79,
              weeklyRemainingIntPct: 93,
              resetTime: new Date((nowSec + 5400) * 1000).toISOString(),
              weeklyResetTime: new Date((nowSec + 172800) * 1000).toISOString(),
            },
          },
        }),
        'utf8'
      );
      merged = await listAccounts({ ...storeOpts, nowMs: nowSec * 1000, skipCredRead: true });
      assert.equal(merged.accounts[0].quota5h, 79, 'Snapshot override 5h failed');
      assert.equal(merged.accounts[0].quotaWeekly, 93, 'Snapshot override 7d failed');

      // C0) Local zero-network expiration resolution for 5h / 7d windows
      const r5Expired = resolveEffectiveWindowQuota(
        {
          quota5h: 7,
          quotaWeekly: 75,
          reset5hAtMs: nowSec * 1000 - 1000,
          resetWeeklyAtMs: nowSec * 1000 + 86400 * 1000,
        },
        nowSec * 1000
      );
      assert.equal(r5Expired.quota5h, 100, 'Expired 5h window should resolve to 100%');
      assert.equal(r5Expired.reset5h, 'Hazır', 'Expired 5h reset should show Hazır');
      assert.equal(r5Expired.quotaWeekly, 75, 'Weekly quota should remain 75%');

      const r5WeeklyCap = resolveEffectiveWindowQuota(
        {
          quota5h: 0,
          quotaWeekly: 0,
          reset5hAtMs: nowSec * 1000 - 1000,
          resetWeeklyAtMs: nowSec * 1000 + 86400 * 1000,
        },
        nowSec * 1000
      );
      assert.equal(r5WeeklyCap.quota5h, 0, 'Weekly cap exhausted (0%) must keep 5h at 0%');
      assert.equal(r5WeeklyCap.reset5h, '—', 'Weekly cap exhausted should show — for 5h reset');

      const rWeeklyExpired = resolveEffectiveWindowQuota(
        {
          quota5h: 0,
          quotaWeekly: 0,
          reset5hAtMs: nowSec * 1000 - 1000,
          resetWeeklyAtMs: nowSec * 1000 - 500,
        },
        nowSec * 1000
      );
      assert.equal(rWeeklyExpired.quotaWeekly, 100, 'Expired weekly window should resolve to 100%');
      assert.equal(rWeeklyExpired.quota5h, 100, 'Expired weekly window should also reset 5h to 100%');
      assert.equal(rWeeklyExpired.resetWeekly, 'Hazır');
      assert.equal(rWeeklyExpired.reset5h, 'Hazır');

      // End-to-end via listAccounts() when cache file resetTime is in the past
      const pastHash = sha256Hex(acc2.email.trim().toLowerCase());
      fs.writeFileSync(
        path.join(storeOpts.cacheDir, `${pastHash}.json`),
        JSON.stringify({
          updatedAt: nowSec - 10,
          payload: {
            quota_summary: {
              groups: [
                {
                  displayName: 'Gemini Pro',
                  buckets: [
                    { window: '5h', remainingFraction: 0.07, resetTime: new Date((nowSec - 60) * 1000).toISOString() },
                    { window: 'weekly', remainingFraction: 0.8, resetTime: new Date((nowSec + 3 * 86400) * 1000).toISOString() },
                  ],
                },
              ],
            },
          },
        }),
        'utf8'
      );
      const expiredListed = await listAccounts({ ...storeOpts, nowMs: nowSec * 1000, skipCredRead: true });
      assert.equal(expiredListed.accounts[0].id, acc2.id, 'Expired 5h (100%) account must default-sort ahead of 79% account');
      assert.equal(expiredListed.accounts[0].quota5h, 100, 'End-to-end expired 5h cache should list as 100%');
      assert.equal(expiredListed.accounts[0].reset5h, 'Hazır', 'End-to-end expired 5h reset should list as Hazır');
      assert.equal(typeof expiredListed.accounts[0].reset5hAtMs, 'number', 'Account record should expose numeric reset5hAtMs');

      // C) Native switch dry-run: default launchOnSwitch=true, conditional OAuth refresh, atomic writes, 0 .bak
      const fetchCalls = [];
      const credWrites = [];
      const relaunches = [];
      const resSwitch = await switchAccountNative(acc2.id, {
        ...storeOpts,
        nowFn: () => nowSec * 1000,
        fetchFn: async (_u, init) => {
          fetchCalls.push(init?.headers || {});
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ access_token: 'ya29.new-beta', expires_in: 3600, token_type: 'Bearer' }),
          };
        },
        credWriteFn: async (json, obj) => credWrites.push({ json, obj }),
        relaunchFn: async (info) => relaunches.push(info),
      });
      assert.equal(resSwitch.ok, true);
      assert.equal(resSwitch.relaunched, true, 'Expected launchOnSwitch default true');
      assert.equal(relaunches.length, 1);
      assert.equal(fetchCalls.length, 1);
      assert.equal(fetchCalls[0]['User-Agent'], 'vscode/1.X.X (Antigravity/4.3.0)');
      assert.equal(credWrites[0].obj.auth_method, 'consumer');
      assert.equal(credWrites[0].obj.token.token_type, 'Bearer');
      assert.match(credWrites[0].obj.token.expiry, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/);
      assert.ok(Buffer.byteLength(credWrites[0].json, 'utf8') <= 2560);

      const standalonePath = path.join(storeOpts.geminiDir, 'jetski-standalone-oauth-token');
      assert.deepEqual(JSON.parse(fs.readFileSync(standalonePath, 'utf8')), credWrites[0].obj);
      const bakFiles = fs.readdirSync(storeOpts.accountsDir).filter((n) => n.endsWith('.bak'));
      assert.equal(bakFiles.length, 0);

      return `Live parity matched cli-status-snapshot.json (${expected5h}% / ${expected7d}%); history merge, floor truncation, & switch dry-run passed`;
    });

    // 4. REAL Windows CredWriteW + CredReadW + CredDeleteW round-trip on disposable target
    await runCheck('4. Real Windows CredWriteW / CredReadW / CredDeleteW round-trip', async () => {
      const testTarget = 'gemini:antigravity-switcher-selftest';
      const testPayload = {
        token: {
          access_token: 'ya29.selftest-dummy-access',
          token_type: 'Bearer',
          refresh_token: '1//selftest-dummy-refresh',
          expiry: formatUtcRfc3339Micros(Math.floor(Date.now() / 1000) + 3600),
        },
        auth_method: 'consumer',
      };
      try {
        await writeWindowsCredential(JSON.stringify(testPayload), testTarget);
        const readBack = await readWindowsCredential({ targetName: testTarget, noCache: true });
        assert.deepEqual(readBack, testPayload, 'Read-back credential did not match written payload');

        // Confirm safety guard refuses deleting live gemini:antigravity
        await assert.rejects(
          () => deleteWindowsCredential('gemini:antigravity'),
          /Refusing to delete live gemini:antigravity/
        );
      } finally {
        await deleteWindowsCredential(testTarget).catch(() => {});
      }
      const afterDelete = await readWindowsCredential({ targetName: testTarget, noCache: true });
      assert.equal(afterDelete, null, 'Test credential still readable after CredDeleteW');
      return `CredWriteW -> CredReadW -> CredDeleteW passed on "${testTarget}" (live target untouched)`;
    });

    // 5. Daemon keep-alive check (>2.5s) with isolated temp portFile & PID file
    await runCheck('5. Daemon keep-alive check (>2.5s resident)', async () => {
      const keepAliveDir = path.join(tmpRoot, 'keepalive');
      fs.mkdirSync(keepAliveDir, { recursive: true });
      const tempPidFile = path.join(keepAliveDir, 'daemon.pid');
      const missingPortFile = path.join(keepAliveDir, 'NoSuchPortFile');
      const harnessScript = `
        import { AccountSwitcherDaemon, acquireSingleInstanceLock } from ${JSON.stringify(pathToFileURL(path.join(DAEMON_DIR, 'main.mjs')).href)};
        const release = acquireSingleInstanceLock(${JSON.stringify(tempPidFile)});
        if (!release) process.exit(2);
        const d = new AccountSwitcherDaemon({ portFile: ${JSON.stringify(missingPortFile)}, pollMs: 500 });
        process.on('SIGTERM', () => { d.stop(); release(); process.exit(0); });
        await d.start();
      `;
      const child = spawn(process.execPath, ['--input-type=module', '-e', harnessScript], {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      try {
        await new Promise((r) => setTimeout(r, 2700));
        assert.equal(child.exitCode, null, `Daemon exited prematurely with code ${child.exitCode}`);
        assert.equal(child.signalCode, null, `Daemon terminated prematurely by signal ${child.signalCode}`);
        assert.ok(fs.existsSync(tempPidFile), 'Temp PID file missing while daemon alive');
      } finally {
        child.kill('SIGTERM');
        await new Promise((resolve) => {
          const t = setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {}
            resolve();
          }, 1500);
          child.once('exit', () => {
            clearTimeout(t);
            resolve();
          });
        });
      }
      return 'Daemon remained resident >2.7s with active interval (no premature exit)';
    });

    // 6. UI static audit (ui-client.js + assets/logo.svg)
    await runCheck('6. UI static audit (boxless, 5h/7d tags, scrollbar clearance, no toggle, 0 green)', async () => {
      const uiSrc = fs.readFileSync(path.join(DAEMON_DIR, 'ui-client.js'), 'utf8');
      const svgSrc = fs.readFileSync(path.join(PLUGIN_DIR, 'assets', 'logo.svg'), 'utf8');

      const forbiddenGreens = [
        '#34D399',
        '#10B981',
        '#22c55e',
        '#4ade80',
        '#16a34a',
        '#059669',
        '#00ff',
        'rgb(52, 211, 153)',
        'rgba(52, 211, 153',
        'rgb(16, 185, 129)',
        'rgb(34, 197, 94)',
        'status-ok',
        'ag-as-status-dot',
      ];
      for (const target of [
        { name: 'ui-client.js', text: uiSrc },
        { name: 'logo.svg', text: svgSrc },
      ]) {
        const low = target.text.toLowerCase();
        for (const g of forbiddenGreens) {
          assert.equal(low.includes(g.toLowerCase()), false, `${target.name} contains forbidden green: ${g}`);
        }
      }

      // Removed launchOnSwitch toggle completely
      assert.equal(uiSrc.includes('Geçişte yeniden başlat'), false, 'Found removed restart toggle text');
      assert.equal(uiSrc.includes('ag-as-pop-foot'), false, 'Found removed .ag-as-pop-foot');
      assert.equal(uiSrc.includes('set-config'), false, 'Found removed set-config call');

      // Scrollbar clearance & boxless CSS rules
      assert.ok(/scrollbar-gutter:\s*stable/.test(uiSrc), 'Missing scrollbar-gutter: stable on .ag-as-list');
      assert.ok(/padding-right:\s*10px/.test(uiSrc), 'Missing padding-right: 10px on .ag-as-list');
      assert.ok(/\.ag-as-seg\s*\{[^}]*background:\s*transparent\s*!important/s.test(uiSrc), 'Missing background: transparent !important on .ag-as-seg');
      assert.equal(uiSrc.includes("role: 'menuitem'"), false, 'ui-client.js still assigns role: menuitem');
      assert.ok(uiSrc.includes('box-shadow: none !important'), 'Missing box-shadow: none !important on .ag-as-row-main');
      assert.ok(uiSrc.includes('prevScrollTop') && uiSrc.includes('listEl.scrollTop = prevScrollTop'), 'Missing popover list scrollTop preservation across re-renders');
      assert.ok(uiSrc.includes('ag-as-q-tag') && uiSrc.includes("'5h'") && uiSrc.includes("'7d'"), 'Missing tiny 5h/7d tags');
      assert.ok(uiSrc.includes('ag-as-footer-tier'), 'Missing footer tier badge (.ag-as-footer-tier)');
      assert.ok(uiSrc.includes('[data-tier="ULTRA"]') && uiSrc.includes('[data-tier="PRO"]') && uiSrc.includes('[data-tier="FREE"]'), 'Missing distinct ULTRA/PRO/FREE tier badge styles');
      assert.ok(uiSrc.includes("'data-tier': tierText"), 'Popover tier badge missing data-tier attribute');
      assert.ok(uiSrc.includes('container-type: normal !important'), 'Missing container-type: normal !important on settings button');
      assert.ok(uiSrc.includes('state.isSwitching = false'), 'Missing state.isSwitching = false reset');
      assert.ok(uiSrc.includes('__agAccountSwitcherOnUpdate'), 'Missing live push handler');
      assert.ok(uiSrc.includes('__agPulseExternalBridge'), 'Missing GravityPrism __agPulseExternalBridge tap');
      assert.ok(uiSrc.includes('five-balance') && uiSrc.includes('week-balance'), 'Missing Shadow DOM #five-balance/#week-balance mirror');
      assert.ok(uiSrc.includes('getEffectiveQuota'), 'Missing in-memory getEffectiveQuota overlay');

      const mainSrc = fs.readFileSync(path.join(DAEMON_DIR, 'main.mjs'), 'utf8');
      const watchBlockMatch = mainSrc.match(/_computeWatchFilesSignature\(\)\s*\{[\s\S]*?\n  \}/);
      assert.ok(watchBlockMatch, 'Missing _computeWatchFilesSignature in main.mjs');
      assert.equal(watchBlockMatch[0].includes('cli-status-snapshot.json'), false, 'main.mjs still polls cli-status-snapshot.json on disk');
      assert.equal(watchBlockMatch[0].includes('account_quota_history.json'), false, 'main.mjs still polls account_quota_history.json on disk');

      // Zero email rendering + owned/no-translate + destroy()
      assert.equal(/\bacc\.email\b|\.email\b/.test(uiSrc), false, 'ui-client.js references .email');
      const nonCssAt = (uiSrc.match(/@[A-Za-z0-9_-]+/g) || []).filter((m) => m !== '@keyframes');
      assert.equal(nonCssAt.length, 0, `Unexpected @ occurrences: ${nonCssAt.join(', ')}`);
      assert.ok(uiSrc.includes('data-ag-owned'), 'Missing data-ag-owned');
      for (const attr of [
        'translate',
        'data-no-translate',
        'data-ag-localization-skip',
        'data-agy-no-translate',
        'data-antigravity-zh-skip',
      ]) {
        assert.ok(uiSrc.includes(attr), `Missing ${attr}`);
      }
      assert.ok(uiSrc.includes('function destroy()') && uiSrc.includes('destroy,'), 'Missing destroy()');

      return '0 green, 0 restart toggle, scrollbar-gutter + padding-right, transparent !important, 5h/7d tags, isSwitching reset verified';
    });

    // 7. Live daemon & CDP DOM verification + manifest validation
    await runCheck('7. Live daemon status, manifest & CDP DOM verification', async () => {
      const pluginJson = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'plugin.json'), 'utf8'));
      const allowedPluginKeys = new Set([
        'name',
        'description',
        'logo',
        'suggestedPrompts',
        'displayName',
        'version',
        'author',
        'homepage',
        'repository',
        'disabled',
      ]);
      for (const key of Object.keys(pluginJson)) {
        assert.ok(allowedPluginKeys.has(key), `Invalid top-level key in plugin.json: ${key}`);
      }
      assert.ok(fs.existsSync(path.join(PLUGIN_DIR, pluginJson.logo)), 'Missing plugin.json logo');
      const sidecarJson = JSON.parse(fs.readFileSync(path.join(DAEMON_DIR, 'sidecar.json'), 'utf8'));
      assert.equal(sidecarJson.command, 'node');
      assert.deepEqual(sidecarJson.args, ['main.mjs']);
      assert.equal(sidecarJson.restart_policy, 'always');
      assert.equal(sidecarJson.has_web_ui, false);

      // Check whether persistent sidecar daemon is currently running via daemon.pid + Win32_Process
      const pidFilePath = path.join(
        os.homedir(),
        '.gemini',
        'antigravity',
        'sidecar_data',
        'antigravity-account-switcher',
        'daemon.pid'
      );
      let sidecarPidInfo = { running: false, pid: null, startedAt: null, isPrePhase3: false };
      if (fs.existsSync(pidFilePath)) {
        try {
          const pidObj = JSON.parse(fs.readFileSync(pidFilePath, 'utf8'));
          const pidNum = Number(pidObj?.pid);
          if (Number.isInteger(pidNum) && pidNum > 0) {
            const procJson = execFileSync(
              'powershell.exe',
              [
                '-NoProfile',
                '-NonInteractive',
                '-Command',
                `$p = Get-CimInstance Win32_Process -Filter "ProcessId=${pidNum}" -ErrorAction SilentlyContinue; if ($p) { @{ pid = $p.ProcessId; name = $p.Name; cmd = $p.CommandLine } | ConvertTo-Json -Compress }`,
              ],
              { encoding: 'utf8', windowsHide: true, timeout: 6000 }
            ).trim();
            if (procJson) {
              const pInfo = JSON.parse(procJson);
              const cmdLow = String(pInfo.cmd || '').toLowerCase();
              const isMainMjs = cmdLow.includes('main.mjs');
              const newestCodeMtimeMs = Math.max(
                fs.statSync(path.join(DAEMON_DIR, 'cockpit-store.mjs')).mtimeMs,
                fs.statSync(path.join(DAEMON_DIR, 'native-switcher.mjs')).mtimeMs,
                fs.statSync(path.join(DAEMON_DIR, 'quota-refresher.mjs')).mtimeMs,
                fs.statSync(path.join(DAEMON_DIR, 'main.mjs')).mtimeMs
              );
              sidecarPidInfo = {
                running: isMainMjs,
                pid: pidNum,
                startedAt: pidObj.startedAt || null,
                isPrePhase3: Boolean(pidObj.startedAt && pidObj.startedAt < newestCodeMtimeMs),
              };
            }
          }
        } catch {}
      }

      const appDataGemini = path.join(os.homedir(), '.gemini', 'antigravity', 'sidecar_data', 'usage-monitor', 'panel', 'data');
      const readLiveSnap = () => {
        const s = JSON.parse(fs.readFileSync(path.join(appDataGemini, 'cli-status-snapshot.json'), 'utf8'));
        return {
          p5h:
            typeof s.quotas.activePool.remainingPct === 'number'
              ? Math.round(s.quotas.activePool.remainingPct)
              : s.quotas.activePool.remainingIntPct,
          p7d:
            typeof s.quotas.activePool.weeklyRemainingPct === 'number'
              ? Math.round(s.quotas.activePool.weeklyRemainingPct)
              : s.quotas.activePool.weeklyRemainingIntPct ?? s.quotas.weekly?.remainingIntPct,
          updatedAtMs: s.updatedAtMs,
        };
      };
      const snapBefore = readLiveSnap();

      const port = discoverActivePort();
      assert.ok(port, 'Antigravity DevToolsActivePort not found');

      // Ensure latest ui-client.js is mounted via --once
      const onceOut = execFileSync(process.execPath, [path.join(DAEMON_DIR, 'main.mjs'), '--once'], {
        encoding: 'utf8',
        timeout: 20000,
      }).trim();
      const onceParsed = JSON.parse(onceOut);
      assert.equal(onceParsed.ok, true);
      assert.ok(onceParsed.attached >= 1, `Expected >=1 attached target`);
      const snapAfter = readLiveSnap();

      const targetsRes = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(3000),
      });
      const targets = await targetsRes.json();
      const eligible = targets.filter(isEligibleTarget);
      assert.ok(eligible.length >= 1, 'No eligible Antigravity targets');

      let verifiedHostCount = 0;
      let summaryNote = '';
      for (const target of eligible) {
        const session = await CdpSession.connect(target.webSocketDebuggerUrl, 4000);
        const pageExceptions = [];
        try {
          session.on('Runtime.exceptionThrown', (params) => {
            pageExceptions.push(params?.exceptionDetails?.text || 'exception');
          });
          await session.send('Runtime.enable', {}, 4000);

          const domCheck = await session.evaluate(`(() => {
            const isHost = Boolean(document.body && (document.body.classList.contains('theme-standalone') || document.body.classList.contains('monaco-workbench') || document.querySelector('[data-testid="sidebar-split"], div[role="navigation"][aria-label="Sidebar"], .monaco-workbench')));
            if (!isHost) return { isHost: false };
            const api = window.__agAccountSwitcherUi;
            const footer = document.querySelector('[data-ag-as-footer="1"]');
            const triggerBtn = footer ? footer.querySelector('button.ag-as-seg-trigger') : null;
            const labelEl = triggerBtn ? triggerBtn.querySelector('.ag-as-seg-label') : null;
            const labelTextNode = labelEl ? labelEl.querySelector('.ag-as-label-text') : null;
            const footerTierEl = labelEl ? labelEl.querySelector('.ag-as-footer-tier') : null;
            const quotaEl = triggerBtn ? triggerBtn.querySelector('.ag-as-seg-quota') : null;
            const settings = document.querySelector('[data-ag-as-settings="1"]');
            if (!footer || !triggerBtn || !labelEl || !labelTextNode || !footerTierEl || !quotaEl || !settings) {
              return { isHost: true, mounted: false };
            }
            const settingsCs = getComputedStyle(settings);
            const settingsRect = settings.getBoundingClientRect();
            const settingsSvg = settings.querySelector('svg');
            const settingsSvgRect = settingsSvg ? settingsSvg.getBoundingClientRect() : null;
            const footerRect = footer.getBoundingClientRect();
            const footerCompact = footer.getAttribute('data-ag-as-compact') === '1';
            const footerCollapsed = footer.getAttribute('data-ag-as-collapsed') === '1';
            const sepCount = footer.querySelectorAll('.ag-as-sep').length;
            const footerBg = getComputedStyle(footer).backgroundColor;
            const triggerBg = getComputedStyle(triggerBtn).backgroundColor;
            const labelBg = getComputedStyle(labelEl).backgroundColor;
            const quotaBg = getComputedStyle(quotaEl).backgroundColor;
            const settingsBg = getComputedStyle(settings).backgroundColor;
            const tags = Array.from(quotaEl.querySelectorAll('.ag-as-q-tag')).map((n) => n.textContent.trim());
            const vals = Array.from(quotaEl.querySelectorAll('.ag-as-q-val')).map((n) => n.textContent.trim());

            // Open popover via unified trigger click
            triggerBtn.click();
            const pop = document.getElementById('ag-as-popover');
            const list = pop ? pop.querySelector('.ag-as-list') : null;
            const listRect = list ? list.getBoundingClientRect() : null;
            const editBtns = pop ? Array.from(pop.querySelectorAll('.ag-as-edit-btn')) : [];
            const clearances = editBtns.map((b) => {
              const r = b.getBoundingClientRect();
              const innerRight = listRect ? (listRect.left + list.clientWidth) : 0;
              return {
                outerClearance: listRect ? Math.round((listRect.right - r.right) * 10) / 10 : -1,
                innerClearance: listRect ? Math.round((innerRight - r.right) * 10) / 10 : -1,
              };
            });
            const popText = pop ? pop.textContent : '';
            const hasRestartToggle = popText.includes('Geçişte yeniden başlat') || Boolean(pop && pop.querySelector('.ag-as-pop-foot'));
            const hasPopSummary = Boolean(pop && pop.querySelector('.ag-as-pop-summary'));
            const refreshBtn = pop ? pop.querySelector('.ag-as-icon-btn') : null;
            const liveRefreshBtn = pop ? pop.querySelector('.ag-as-live-btn[data-ag-as-action="refresh-live"]') : null;
            const liveRefreshBg = liveRefreshBtn ? getComputedStyle(liveRefreshBtn).backgroundColor : null;
            const liveRefreshGap =
              liveRefreshBtn && refreshBtn
                ? Math.round((refreshBtn.getBoundingClientRect().left - liveRefreshBtn.getBoundingClientRect().right) * 10) / 10
                : -1;
            const refreshAlignedDelta =
              refreshBtn && editBtns[0]
                ? Math.round(Math.abs(refreshBtn.getBoundingClientRect().right - editBtns[0].getBoundingClientRect().right) * 10) / 10
                : -1;
            const hasTableHead = Boolean(pop && pop.querySelector('.ag-as-table-head'));
            const checkSlotCount = pop ? pop.querySelectorAll('.ag-as-check-slot').length : -1;
            const truncatedResets = pop
              ? Array.from(pop.querySelectorAll('.ag-as-cell-reset')).filter((el) => el.scrollWidth > el.clientWidth + 1).length
              : -1;
            const greenDots = Array.from(document.querySelectorAll('[data-ag-as-node="1"], [data-ag-as-footer="1"] *')).filter((el) => {
              const bg = getComputedStyle(el).backgroundColor || '';
              return /52,\s*211,\s*153|16,\s*185,\s*129|34,\s*197,\s*94|74,\s*222,\s*128/.test(bg);
            }).length;

            const pulseHost =
              document.querySelector('#ag-prism-pulse-bar, [data-ag-prism-pulse-bar="true"], #ag-pulse-status-bar, [data-ag-pulse-bar="true"]');
            const pulseSr = pulseHost ? pulseHost.shadowRoot : null;
            const pulse5hText = pulseSr?.getElementById('five-balance')?.textContent?.trim() || null;
            const pulse7dText = pulseSr?.getElementById('week-balance')?.textContent?.trim() || null;

            return {
              isHost: true,
              mounted: true,
              apiState: api.getState(),
              labelText: labelTextNode.textContent.trim(),
              footerTierText: footerTierEl.hidden ? '' : footerTierEl.textContent.trim(),
              footerTierVisible: !footerTierEl.hidden && footerTierEl.getBoundingClientRect().width > 0,
              settingsContainerType: settingsCs.containerType,
              settingsWidth: Math.round(settingsRect.width * 10) / 10,
              settingsIconClipped: Boolean(
                settingsSvgRect &&
                (settingsSvgRect.left < settingsRect.left - 0.5 || settingsSvgRect.right > settingsRect.right + 0.5)
              ),
              footerWidth: Math.round(footerRect.width * 10) / 10,
              footerCompact,
              footerCollapsed,
              quotaText: quotaEl.textContent.trim(),
              sepCount,
              tags,
              vals,
              pulse5hText,
              pulse7dText,
              footerBg,
              triggerBg,
              labelBg,
              quotaBg,
              settingsBg,
              hasPopover: Boolean(pop),
              hasRestartToggle,
              hasPopSummary,
              hasLiveRefreshBtn: Boolean(liveRefreshBtn),
              liveRefreshBg,
              liveRefreshGap,
              refreshAlignedDelta,
              hasTableHead,
              checkSlotCount,
              truncatedResets,
              clearances,
              greenDots,
            };
          })()`);

          if (!domCheck.isHost) continue;

          // Verify .ag-as-row-main stays transparent with no nested box-shadow on :hover
          // and .ag-as-list preserves scrollTop across re-renders
          let rowMainHover = { bg: null, shadow: null };
          let scrollPreserved = { testable: false, before: 0, after: 0 };
          try {
            scrollPreserved = await session.evaluate(`(async () => {
              const list = document.querySelector('#ag-as-popover .ag-as-list');
              if (!list || list.scrollHeight <= list.clientHeight + 4) {
                return { testable: false, before: 0, after: 0 };
              }
              const target = Math.min(48, list.scrollHeight - list.clientHeight);
              list.scrollTop = target;
              const before = list.scrollTop;
              await window.__agAccountSwitcherUi.refresh();
              const listAfter = document.querySelector('#ag-as-popover .ag-as-list');
              return { testable: true, before, after: listAfter ? listAfter.scrollTop : -1 };
            })()`, true, 5000);
            await session.send('DOM.enable', {}, 4000);
            await session.send('CSS.enable', {}, 4000);
            const doc = await session.send('DOM.getDocument', { depth: 3 }, 4000);
            const qMain = await session.send(
              'DOM.querySelector',
              { nodeId: doc.root.nodeId, selector: '#ag-as-popover .ag-as-row.is-active .ag-as-row-main' },
              4000
            );
            if (qMain?.nodeId) {
              await session.send(
                'CSS.forcePseudoState',
                { nodeId: qMain.nodeId, forcedPseudoClasses: ['hover'] },
                4000
              );
              rowMainHover = await session.evaluate(`(() => {
                const el = document.querySelector('#ag-as-popover .ag-as-row.is-active .ag-as-row-main');
                if (!el) return { bg: null, shadow: null };
                const cs = getComputedStyle(el);
                return { bg: cs.backgroundColor, shadow: cs.boxShadow };
              })()`);
              await session.send(
                'CSS.forcePseudoState',
                { nodeId: qMain.nodeId, forcedPseudoClasses: [] },
                4000
              );
            }
          } finally {
            await session.evaluate('window.__agAccountSwitcherUi.closePopover()').catch(() => {});
          }
          const popoverClosed = await session.evaluate("!document.getElementById('ag-as-popover')");
          assert.equal(rowMainHover.bg, 'rgba(0, 0, 0, 0)', `Hovered .ag-as-row-main bg not transparent: ${rowMainHover.bg}`);
          assert.equal(rowMainHover.shadow, 'none', `Hovered .ag-as-row-main has unexpected boxShadow: ${rowMainHover.shadow}`);
          if (scrollPreserved.testable) {
            assert.equal(scrollPreserved.after, scrollPreserved.before, `Popover scrollTop reset on re-render (before=${scrollPreserved.before}, after=${scrollPreserved.after})`);
          }
          domCheck.popoverClosed = popoverClosed;
          verifiedHostCount += 1;
          assert.equal(domCheck.mounted, true, 'Footer not mounted in host');
          assert.ok(domCheck.apiState.accountCount > 0, 'accountCount is 0');
          assert.equal(domCheck.labelText.includes('@'), false, 'Label contains @');
          assert.equal(domCheck.settingsContainerType, 'normal', `Settings container-type not reset: ${domCheck.settingsContainerType}`);
          assert.ok(domCheck.settingsWidth >= 27.5, `Settings button collapsed (${domCheck.settingsWidth}px)`);
          assert.equal(domCheck.settingsIconClipped, false, 'Settings gear SVG is clipped horizontally');
          if (!domCheck.footerCollapsed && !domCheck.footerCompact && domCheck.footerWidth >= 296) {
            assert.ok(domCheck.settingsWidth >= 60, `Expected full Settings button (>=60px) at width ${domCheck.footerWidth}px, got ${domCheck.settingsWidth}px`);
          }
          const expectedActiveTier = (await listAccounts({
            labelsFile: path.join(tmpRoot, 'tier-check-labels.json'),
            configFile: path.join(tmpRoot, 'tier-check-config.json'),
          })).accounts.find((a) => a.isCurrent)?.tier || '';
          if (expectedActiveTier) {
            assert.equal(domCheck.footerTierVisible, true, 'Footer tier badge not visible for active account');
            assert.equal(domCheck.footerTierText, expectedActiveTier, `Footer tier mismatch: got "${domCheck.footerTierText}", expected "${expectedActiveTier}"`);
          }
          assert.deepEqual(domCheck.tags, ['5h', '7d'], `Expected ['5h','7d'] tags, got ${JSON.stringify(domCheck.tags)}`);
          assert.equal(domCheck.vals.length, 2, `Expected 2 quota values, got ${JSON.stringify(domCheck.vals)}`);
          const dom5h = parseInt(domCheck.vals[0], 10);
          const dom7d = parseInt(domCheck.vals[1], 10);
          assert.ok(Number.isInteger(dom5h) && dom5h >= 0 && dom5h <= 100, `Invalid DOM 5h: ${domCheck.vals[0]}`);
          assert.ok(Number.isInteger(dom7d) && dom7d >= 0 && dom7d <= 100, `Invalid DOM 7d: ${domCheck.vals[1]}`);
          const hasLivePulse5h = Boolean(domCheck.pulse5hText && /\d+%/.test(domCheck.pulse5hText));
          const hasLivePulse7d = Boolean(domCheck.pulse7dText && /\d+%/.test(domCheck.pulse7dText));
          if (hasLivePulse5h) {
            assert.equal(domCheck.vals[0], domCheck.pulse5hText, `Sidebar 5h (${domCheck.vals[0]}) != chat bar (${domCheck.pulse5hText})`);
          }
          if (hasLivePulse7d) {
            assert.equal(domCheck.vals[1], domCheck.pulse7dText, `Sidebar 7d (${domCheck.vals[1]}) != chat bar (${domCheck.pulse7dText})`);
          }
          if (!hasLivePulse5h || !hasLivePulse7d) {
            const exactMatch =
              (dom5h === snapBefore.p5h && dom7d === snapBefore.p7d) ||
              (dom5h === snapAfter.p5h && dom7d === snapAfter.p7d);
            const nearLive =
              Math.abs(dom5h - snapAfter.p5h) <= 10 && Math.abs(dom7d - snapAfter.p7d) <= 4;
            assert.ok(
              exactMatch || nearLive,
              `Footer quota [${dom5h}%, ${dom7d}%] diverged from live cli-status-snapshot (before=[${snapBefore.p5h}%, ${snapBefore.p7d}%], after=[${snapAfter.p5h}%, ${snapAfter.p7d}%])`
            );
          }
          assert.equal(domCheck.sepCount, 1, `Expected 1 divider in footer, got ${domCheck.sepCount}`);
          for (const [k, v] of [
            ['footerBg', domCheck.footerBg],
            ['triggerBg', domCheck.triggerBg],
            ['labelBg', domCheck.labelBg],
            ['quotaBg', domCheck.quotaBg],
            ['settingsBg', domCheck.settingsBg],
          ]) {
            assert.equal(v, 'rgba(0, 0, 0, 0)', `${k} is not transparent: ${v}`);
          }
          assert.equal(domCheck.hasPopover, true, 'Popover did not open on click');
          assert.equal(domCheck.hasRestartToggle, false, 'Restart toggle still present in popover');
          assert.equal(domCheck.hasPopSummary, false, 'Removed .ag-as-pop-summary still present in header');
          assert.equal(domCheck.hasLiveRefreshBtn, true, 'Missing direct live refresh button (.ag-as-live-btn)');
          assert.equal(domCheck.liveRefreshBg, 'rgba(0, 0, 0, 0)', `Live refresh button bg not transparent: ${domCheck.liveRefreshBg}`);
          assert.ok(domCheck.liveRefreshGap >= 2, `Live refresh button overlaps cache refresh button (gap=${domCheck.liveRefreshGap}px)`);
          assert.ok(domCheck.refreshAlignedDelta >= 0 && domCheck.refreshAlignedDelta <= 2, `Refresh button misaligned with edit column (delta=${domCheck.refreshAlignedDelta}px)`);
          assert.equal(domCheck.hasTableHead, true, 'Missing Option #6 .ag-as-table-head');
          assert.equal(domCheck.checkSlotCount, 0, 'Left check-slot gutter still present');
          assert.equal(domCheck.truncatedResets, 0, 'One or more reset countdowns truncated');
          assert.ok(domCheck.clearances.length > 0, 'No edit buttons found in popover');
          for (const c of domCheck.clearances) {
            assert.ok(
              c.innerClearance >= 8,
              `Edit button inner clearance < 8px (${c.innerClearance}px, outer=${c.outerClearance}px)`
            );
          }
          assert.equal(domCheck.popoverClosed, true, 'Popover did not close cleanly');
          assert.equal(domCheck.greenDots, 0, 'Green dot detected in live DOM');
          assert.equal(pageExceptions.length, 0, `Page exceptions: ${pageExceptions.join('; ')}`);

          const minClearance = Math.min(...domCheck.clearances.map((c) => c.innerClearance));
          const sidecarStatus = sidecarPidInfo.running
            ? `pid=${sidecarPidInfo.pid}${sidecarPidInfo.isPrePhase3 ? ' (pre-Phase3 in-memory; plugin reload needed)' : ' (current)'}`
            : 'not running';
          summaryNote = `Option #6 table mounted "${domCheck.labelText}" [${domCheck.footerTierText || '—'}] | 5h ${dom5h}% · 7d ${dom7d}% (snap=${snapAfter.p5h}%/${snapAfter.p7d}%), settingsW=${domCheck.settingsWidth}px, checkSlots=0, truncatedResets=0, minEditClearance=${minClearance}px, sidecar=${sidecarStatus}`;
        } finally {
          session.close();
        }
      }

      assert.ok(verifiedHostCount >= 1, 'No host target verified');
      return summaryNote;
    });

    // 8. Out-of-Job Relaunch Probe via Task Scheduler COM (WScript GUI zero-flash + PowerShell fallback)
    await runCheck('8. Out-of-Job Task Scheduler launch probe (wscript.exe zero-flash + svchost parent)', async () => {
      const jsRelaunchScript = buildRelaunchJScript('C:\\App\\Antigravity.exe');
      assert.ok(jsRelaunchScript.includes('--remote-debugging-port'), 'JScript relaunch missing --remote-debugging-port');
      assert.ok(jsRelaunchScript.includes('language_server'), 'JScript relaunch missing language_server cleanup');
      assert.ok(jsRelaunchScript.includes(', 1, false)'), 'JScript relaunch missing SW_SHOWNORMAL run flags');
      assert.equal(/\b(?:const|let)\s+|=>/.test(jsRelaunchScript), false, 'JScript must be pure ES3 (no const/let/=>)');

      const psRelaunchScript = buildRelaunchPsScript('C:\\App\\Antigravity.exe');
      assert.ok(psRelaunchScript.includes('--remote-debugging-port'), 'PS relaunch script missing --remote-debugging-port');
      assert.ok(psRelaunchScript.includes('-WindowStyle Normal'), 'PS relaunch script missing -WindowStyle Normal');
      assert.ok(psRelaunchScript.includes('language_server'), 'PS relaunch script missing language_server cleanup');

      const wsTaskName = 'AntigravityAccountSwitcherWScriptSelfTest';
      const wsProbeFile = path.join(tmpRoot, 'out_of_job_wscript_probe.json');
      const wsProbe = [
        'var fso = new ActiveXObject("Scripting.FileSystemObject");',
        'var sh = new ActiveXObject("WScript.Shell");',
        'try {',
        '  try {',
        '    var ts = new ActiveXObject("Schedule.Service");',
        '    ts.Connect();',
        `    ts.GetFolder("\\\\").DeleteTask("${escapeForJScriptString(wsTaskName)}", 0);`,
        '  } catch (e) {}',
        `  var wmi = GetObject("${escapeForJScriptString('winmgmts:{impersonationLevel=impersonate}!\\\\.\\root\\cimv2')}");`,
        '  var selfFull = String(WScript.FullName || "");',
        '  var exeName = fso.GetFileName(selfFull);',
        '  var scriptFull = String(WScript.ScriptFullName || "");',
        '  var en = new Enumerator(wmi.ExecQuery("SELECT ProcessId, ParentProcessId, SessionId, Name FROM Win32_Process WHERE Name = \'wscript.exe\'"));',
        '  var myPid = 0; var parentPid = 0; var sessionId = 0;',
        '  for (; !en.atEnd(); en.moveNext()) {',
        '    var p = en.item();',
        '    myPid = Number(p.ProcessId) || 0;',
        '    parentPid = Number(p.ParentProcessId) || 0;',
        '    sessionId = Number(p.SessionId) || 0;',
        '  }',
        '  var parentName = "";',
        '  if (parentPid > 0) {',
        '    var pe = new Enumerator(wmi.ExecQuery("SELECT Name FROM Win32_Process WHERE ProcessId = " + parentPid));',
        '    if (!pe.atEnd()) parentName = String(pe.item().Name || "");',
        '  }',
        '  var esc = function(s) { return String(s).replace(/\\\\/g, "\\\\\\\\").replace(/"/g, "\\\\\\""); };',
        '  var json = \'{"parentPid":\' + parentPid + \',"parentName":"\' + esc(parentName) + \'","exeName":"\' + esc(exeName) + \'","sessionId":\' + sessionId + \',"pid":\' + myPid + \',"scriptPath":"\' + esc(scriptFull) + \'"}\';',
        `  var tf = fso.CreateTextFile("${escapeForJScriptString(wsProbeFile)}", true, false);`,
        '  tf.Write(json);',
        '  tf.Close();',
        '} finally {',
        '  try { fso.DeleteFile(WScript.ScriptFullName, true); } catch (e) {}',
        '}',
        '',
      ].join('\r\n');

      const wsStarted = Date.now();
      await launchOutOfJobWScript(wsProbe, { taskName: wsTaskName, timeoutMs: 10000 });
      const wsDeadline = Date.now() + 8000;
      while (!fs.existsSync(wsProbeFile) && Date.now() < wsDeadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      const wsElapsedMs = Date.now() - wsStarted;
      assert.ok(fs.existsSync(wsProbeFile), 'Out-of-Job WScript helper did not write probe output within 8s');
      const wsResult = JSON.parse(fs.readFileSync(wsProbeFile, 'utf8'));
      assert.equal(
        String(wsResult.exeName || '').toLowerCase(),
        'wscript.exe',
        `Expected GUI-subsystem wscript.exe, got ${wsResult.exeName}`
      );
      assert.equal(
        String(wsResult.parentName || '').toLowerCase(),
        'svchost.exe',
        `Expected Task Scheduler svchost.exe parent, got ${wsResult.parentName}`
      );
      assert.ok(Number(wsResult.sessionId) >= 1, `Expected interactive sessionId >= 1, got ${wsResult.sessionId}`);
      await new Promise((r) => setTimeout(r, 150));
      assert.equal(fs.existsSync(wsResult.scriptPath), false, `Temp helper script was not self-deleted: ${wsResult.scriptPath}`);

      const probeTaskName = 'AntigravityAccountSwitcherSelfTest';
      const probeFile = path.join(tmpRoot, 'out_of_job_probe.json');
      const escapedProbeFile = probeFile.replace(/'/g, "''");
      const padComment = `# ${'relaunch-stdin-padding '.repeat(24)}\n`.repeat(5);
      const probeScript = `
$ErrorActionPreference = 'Stop'
${padComment}
try {
  $tsClean = New-Object -ComObject Schedule.Service
  $tsClean.Connect()
  $tsClean.GetFolder('\\').DeleteTask('${probeTaskName}', 0)
} catch {}
$proc = Get-Process -Id $PID
$wmi = Get-CimInstance Win32_Process -Filter "ProcessId=$PID"
$parent = if ($wmi) { Get-CimInstance Win32_Process -Filter "ProcessId=$($wmi.ParentProcessId)" } else { $null }
$obj = @{
  parentPid = if ($wmi) { $wmi.ParentProcessId } else { 0 }
  parentName = if ($parent) { $parent.Name } else { '' }
  sessionId = $proc.SessionId
  pid = $PID
} | ConvertTo-Json -Compress
[System.IO.File]::WriteAllText('${escapedProbeFile}', $obj, [System.Text.Encoding]::UTF8)
`;
      assert.ok(probeScript.length >= 2200, `Expected >=2200 char probeScript, got ${probeScript.length}`);
      await launchOutOfJobPowerShell(probeScript, { taskName: probeTaskName, timeoutMs: 10000 });
      const deadline = Date.now() + 8000;
      while (!fs.existsSync(probeFile) && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 150));
      }
      assert.ok(fs.existsSync(probeFile), 'Out-of-Job scheduled helper did not write probe output within 8s');
      const probe = JSON.parse(fs.readFileSync(probeFile, 'utf8').replace(/^\uFEFF/, ''));
      assert.equal(
        String(probe.parentName || '').toLowerCase(),
        'svchost.exe',
        `Expected Task Scheduler svchost.exe parent (outside Antigravity Job Object), got ${probe.parentName}`
      );
      assert.ok(Number(probe.sessionId) >= 1, `Expected interactive sessionId >= 1, got ${probe.sessionId}`);

      const checkTaskExists = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `$ts = New-Object -ComObject Schedule.Service; $ts.Connect(); $r = @(); foreach ($n in @('${wsTaskName}','${probeTaskName}')) { try { $null = $ts.GetFolder('\\').GetTask($n); $r += $n } catch {} }; if ($r.Count -eq 0) { 'CLEAN' } else { $r -join ',' }`,
        ],
        { encoding: 'utf8', windowsHide: true, timeout: 6000 }
      ).trim();
      assert.equal(checkTaskExists, 'CLEAN', `Tasks not cleaned up: ${checkTaskExists}`);
      return `exe=${wsResult.exeName} (${wsElapsedMs}ms), parent=${wsResult.parentName} (pid=${wsResult.parentPid}), sessionId=${wsResult.sessionId}, psFallback=ok, task=${checkTaskExists}`;
    });

    // 9. Regression suite for store, switcher, daemon watch, and manifest fixes
    await runCheck('9. Regression checks (FREE models fallback, dedup, oversized id_token, sidecar filter, watch sig)', async () => {
      const regDir = path.join(tmpRoot, 'regressions');
      const { storeOpts, acc1, acc2, nowSec } = createTempCockpitFixture(regDir);

      // A) parseTimestampMs unix seconds + numeric string, redactSecrets trailing hyphen, getLabels control chars
      assert.equal(parseTimestampMs(1796321709), 1796321709000);
      assert.equal(parseTimestampMs('1796321709000'), 1796321709000);
      assert.equal(redactSecrets('tok="ya29.abcdefghij-"'), 'tok="[redacted-token]"');
      fs.mkdirSync(path.dirname(storeOpts.labelsFile), { recursive: true });
      fs.writeFileSync(storeOpts.labelsFile, JSON.stringify({ [acc1.id]: 'Bad\u0007\u0000  Label\t!' }), 'utf8');
      assert.equal(getLabels(storeOpts)[acc1.id], 'Bad Label !');

      // B) FREE account cache fallback (payload.models without quota_summary)
      const freeEmail = 'free.user@example.com';
      const freeHash = sha256Hex(freeEmail);
      const updatedMs = nowSec * 1000;
      fs.writeFileSync(
        path.join(storeOpts.cacheDir, `${freeHash}.json`),
        JSON.stringify({
          updatedAt: updatedMs,
          payload: {
            models: {
              'gemini-3-flash': { quotaInfo: { remainingFraction: 0.65, resetTime: new Date(updatedMs + 4 * 3600 * 1000).toISOString() } },
              'gemini-4-hydrogen-high': { quotaInfo: { remainingFraction: 0.92, resetTime: new Date(updatedMs + 6 * 86400 * 1000).toISOString() } },
            },
          },
        }),
        'utf8'
      );
      const freeQ = parseQuotaFromCache(freeEmail, { ...storeOpts, nowMs: updatedMs });
      assert.equal(freeQ.quota5h, 65);
      assert.equal(freeQ.quotaWeekly, 92);

      // C) Refresh-token match wins over earlier email match + deleted indexCurrentId falls back to current_account.json + stale snapshot ignored
      const db = new DatabaseSync(storeOpts.sqlitePath);
      db.prepare('UPDATE account_index_state SET state = ? WHERE singleton = 1').run(
        JSON.stringify({ source: 0, version: 1, current_id: 'deleted-nonexistent-id' })
      );
      db.close();
      fs.writeFileSync(storeOpts.currentAccountPath, JSON.stringify({ email: acc2.email, updated_at: nowSec }), 'utf8');
      fs.writeFileSync(
        path.join(storeOpts.usageMonitorDataDir, 'cli-status-snapshot.json'),
        JSON.stringify({
          updatedAtMs: updatedMs,
          quotas: { meta: { hasOfficialData: true, isStale: true }, activePool: { remainingPct: 1, weeklyRemainingPct: 1 } },
        }),
        'utf8'
      );
      const fallbackRes = await listAccounts({ ...storeOpts, nowMs: updatedMs, skipCredRead: true });
      assert.equal(fallbackRes.activeId, acc2.id, 'Deleted indexCurrentId should fall back to current_account.json');
      assert.equal(fallbackRes.accounts.find((a) => a.id === acc2.id)?.quota5h, 42, 'Stale snapshot must not override quota');

      const priorityRes = await listAccounts({
        ...storeOpts,
        nowMs: updatedMs,
        readCredFn: async () => ({
          id_token_email: acc1.email,
          token: { refresh_token: acc2.token.refresh_token },
        }),
      });
      assert.equal(priorityRes.activeId, acc2.id, 'refresh_token hash match must take precedence over email match');

      // D) Oversized id_token (>2560B) stripped gracefully so CredWriteW succeeds + fetch signal attached
      const bigAcc = readAccountRecord(acc2.id, storeOpts).account;
      bigAcc.token.id_token = `eyJhbGciOiJSUzI1NiJ9.${'a'.repeat(2600)}.sig`;
      writeAccountRecord(acc2.id, bigAcc, storeOpts);
      let capturedSignal = null;
      let writtenCredObj = null;
      const bigSwitch = await switchAccountNative(acc2.id, {
        ...storeOpts,
        nowFn: () => updatedMs,
        launchOnSwitch: false,
        fetchFn: async (_u, init) => {
          capturedSignal = init?.signal || null;
          return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'ya29.big-test', expires_in: 3600 }) };
        },
        credWriteFn: async (json, obj) => {
          assert.ok(Buffer.byteLength(json, 'utf8') <= 2560);
          writtenCredObj = obj;
        },
      });
      assert.equal(bigSwitch.ok, true);
      assert.ok(capturedSignal, 'OAuth refresh fetch must attach AbortSignal timeout');
      assert.equal('id_token' in writtenCredObj, false, 'Oversized id_token should be omitted to stay under 2560B');

      // E) Relaunch scripts filter out --import= / sidecar / .mjs processes and check ParentProcessId
      const jsR = buildRelaunchJScript('C:\\App\\Antigravity.exe');
      const psR = buildRelaunchPsScript('C:\\App\\Antigravity.exe');
      for (const needle of ['--import=', '--ms-enable-electron-run-as-node', 'ParentProcessId', 'mjs']) {
        assert.ok(jsR.includes(needle), `buildRelaunchJScript missing ${needle}`);
        assert.ok(psR.includes(needle), `buildRelaunchPsScript missing ${needle}`);
      }

      // F) Watch signature detects in-place cache file edits
      const daemon = new AccountSwitcherDaemon({ storeOpts });
      const sig1 = daemon._computeWatchFilesSignature();
      const targetCache = path.join(storeOpts.cacheDir, `${freeHash}.json`);
      fs.writeFileSync(targetCache, fs.readFileSync(targetCache, 'utf8') + '   ', 'utf8');
      const sig2 = daemon._computeWatchFilesSignature();
      assert.notEqual(sig1, sig2, 'Watch signature must change on in-place cache file update');

      // G) Zero legacy xnnnc username in plugin manifest & READMEs
      for (const rel of ['plugin.json', 'README.md', 'README.en.md']) {
        const txt = fs.readFileSync(path.join(PLUGIN_DIR, rel), 'utf8');
        assert.equal(/xnnnc/i.test(txt), false, `${rel} still contains legacy xnnnc URL`);
      }

      return 'FREE models fallback, cred priority, stale snapshot, oversized id_token, sidecar filter, watch sig, and manifest URLs passed';
    });

    // 10. Direct live quota refresher (exact Cockpit Tools wire protocol, sequential pacing, anti-spam TTL, denial guards, zero leaks)
    await runCheck('10. Direct live quota refresh (Cockpit Tools parity, sequential pacing, TTL, denial & zero leaks)', async () => {
      const liveDir = path.join(tmpRoot, 'live-refresh');
      const { storeOpts, acc1, acc2, nowSec } = createTempCockpitFixture(liveDir);
      const nowMs = nowSec * 1000;
      const future5h = new Date(nowMs + 4 * 3600 * 1000).toISOString();
      const future7d = new Date(nowMs + 6 * 86400 * 1000).toISOString();

      let oauthRefreshCalls = 0;
      let acc1UnauthorizedOnce = true;
      let inFlight = 0;
      let maxInFlight = 0;
      let cloudCodeCalls = 0;
      let freeSummaryCalls = 0;
      let sawLcaHeaders = false;
      let sawAidevUa = false;
      let sawFullMetadata = false;
      let sawAicodeConsumersProject = false;

      const mockFetch = async (url, init = {}) => {
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        try {
          const u = String(url);
          const hdrs = init.headers || {};
          if (u.startsWith('https://oauth2.googleapis.com/token')) {
            oauthRefreshCalls += 1;
            const bodyStr = String(init.body || '');
            const isAlpha = bodyStr.includes(encodeURIComponent(acc1.token.refresh_token));
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  access_token: isAlpha ? 'ya29.alpha-refreshed' : 'ya29.beta-refreshed',
                  expires_in: 3600,
                  token_type: 'Bearer',
                }),
            };
          }

          cloudCodeCalls += 1;
          const auth = String(hdrs.Authorization || '');
          const parsedBody = init.body ? JSON.parse(String(init.body)) : {};
          if (parsedBody.project === 'aicode-consumers') {
            sawAicodeConsumersProject = true;
          }

          // Simulate 401 on acc1's initial token to test automatic OAuth force-refresh + retry
          if (auth.includes('ya29.test-access-alpha') && acc1UnauthorizedOnce) {
            acc1UnauthorizedOnce = false;
            return { ok: false, status: 401, text: async () => '{"error":"unauthorized"}' };
          }
          if (u.includes(':loadCodeAssist')) {
            if (
              String(hdrs['User-Agent'] || '').includes('google-api-nodejs-client/') &&
              String(hdrs['x-goog-api-client'] || '').startsWith('gl-node/')
            ) {
              sawLcaHeaders = true;
            }
            if (
              parsedBody?.mode === 'FULL_ELIGIBILITY_CHECK' &&
              parsedBody?.metadata?.ideName === 'antigravity' &&
              parsedBody?.metadata?.pluginType === 'GEMINI'
            ) {
              sawFullMetadata = true;
            }
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  cloudaicompanionProject: auth.includes('alpha') ? 'proj-alpha' : 'aicode-consumers',
                  paidTier: { id: auth.includes('alpha') ? 'g1-pro-tier' : 'free-tier' },
                }),
            };
          }
          if (String(hdrs['User-Agent'] || '').includes('aidev_client;')) {
            sawAidevUa = true;
          }
          if (u.includes(':fetchAvailableModels')) {
            if (auth.includes('alpha')) {
              return {
                ok: true,
                status: 200,
                text: async () =>
                  JSON.stringify({
                    models: { 'gemini-4-neon-high': { quotaInfo: { remainingFraction: 0.77, resetTime: future5h } } },
                  }),
              };
            }
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  models: {
                    'gemini-3-flash': { quotaInfo: { remainingFraction: 0.64, resetTime: future5h } },
                    'gemini-4-hydrogen-high': { quotaInfo: { remainingFraction: 0.81, resetTime: future7d } },
                  },
                }),
            };
          }
          if (u.includes(':retrieveUserQuotaSummary')) {
            if (!auth.includes('alpha')) {
              freeSummaryCalls += 1;
              return { ok: false, status: 403, text: async () => '{"error":{"message":"Forbidden"}}' };
            }
            // Test Proto3 omitted remainingFraction on exhausted 5h bucket (should parse as 0%)
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  groups: [
                    {
                      displayName: 'Gemini Models',
                      buckets: [
                        { bucketId: 'gemini-5h', window: '5h', resetTime: future5h },
                        { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.55, resetTime: future7d },
                      ],
                    },
                  ],
                }),
            };
          }
          return { ok: false, status: 404, text: async () => '{}' };
        } finally {
          inFlight -= 1;
        }
      };

      // Force network refresh (cacheTtlMs: 0 for initial run)
      const rpcRes = await handleRpcRequest(
        { action: 'refresh-live' },
        {
          storeOpts: { ...storeOpts, skipCredRead: true },
          refreshOpts: {
            fetchFn: mockFetch,
            nowFn: () => nowMs,
            singleFlight: false,
            force: true,
            interAccountDelayMs: 0,
          },
        }
      );

      assert.equal(rpcRes.ok, true);
      assert.equal(rpcRes.refreshedCount, 2);
      assert.equal(rpcRes.failedCount, 0);
      assert.equal(oauthRefreshCalls, 2, 'Expected 2 OAuth refreshes (acc1 401 retry + acc2 expiring token)');
      assert.equal(maxInFlight, 1, `Expected strict sequential requests (maxInFlight=1), got ${maxInFlight}`);
      assert.equal(sawLcaHeaders, true, 'loadCodeAssist missing Cockpit Tools google-api-nodejs-client / x-goog-api-client headers');
      assert.equal(sawFullMetadata, true, 'loadCodeAssist missing FULL_ELIGIBILITY_CHECK & full metadata');
      assert.equal(sawAidevUa, true, 'fetchAvailableModels/retrieveUserQuotaSummary missing aidev_client User-Agent');
      assert.equal(sawAicodeConsumersProject, false, 'Must never send project: "aicode-consumers"');
      assert.equal(freeSummaryCalls, 0, 'FREE account should skip guaranteed-403 retrieveUserQuotaSummary when models succeeded');

      const resAlpha = rpcRes.accounts.find((a) => a.id === acc1.id);
      const resBeta = rpcRes.accounts.find((a) => a.id === acc2.id);
      assert.equal(resAlpha.tier, 'PRO', 'Alpha paidTier g1-pro-tier must persist as PRO');
      assert.equal(resBeta.tier, 'FREE', 'Beta paidTier free-tier must override stale stored g1-ultra-tier');
      assert.equal(resAlpha.quota5h, 0, 'Proto3 omitted remainingFraction with future resetTime must parse as 0%');
      assert.equal(resAlpha.quotaWeekly, 55, 'Expected alpha weekly 55%');
      assert.equal(resBeta.quota5h, 64, 'Expected FREE beta 5h 64% from models');
      assert.equal(resBeta.quotaWeekly, 81, 'Expected FREE beta 7d 81% from models');

      // Anti-spam 60s cache TTL: immediate second refresh must make 0 network calls
      const callsBeforeSecond = cloudCodeCalls;
      const secondRes = await handleRpcRequest(
        { action: 'refresh-live' },
        {
          storeOpts: { ...storeOpts, skipCredRead: true },
          refreshOpts: {
            fetchFn: mockFetch,
            nowFn: () => nowMs + 10000,
            singleFlight: false,
            interAccountDelayMs: 0,
          },
        }
      );
      assert.equal(secondRes.ok, true);
      assert.equal(secondRes.refreshedCount, 0);
      assert.equal(secondRes.cachedCount, 2);
      assert.equal(cloudCodeCalls, callsBeforeSecond, 'Second refresh within 60s TTL must make zero Cloud Code API calls');

      // Verify Cockpit Tools v2 cache schema (projectId=null for aicode-consumers) & zero .bak files
      const alphaCache = JSON.parse(
        fs.readFileSync(path.join(storeOpts.cacheDir, `${sha256Hex(acc1.email)}.json`), 'utf8')
      );
      const betaCache = JSON.parse(
        fs.readFileSync(path.join(storeOpts.cacheDir, `${sha256Hex(acc2.email)}.json`), 'utf8')
      );
      assert.equal(alphaCache.version, 2);
      assert.equal(alphaCache.source, 'authorized');
      assert.equal(alphaCache.customSource, 'desktop');
      assert.equal(alphaCache.projectId, 'proj-alpha');
      assert.equal(betaCache.projectId, null, 'aicode-consumers must be stored as projectId: null');
      assert.ok(alphaCache.payload?.quota_summary?.groups?.length === 1);
      assert.equal(fs.readdirSync(storeOpts.accountsDir).filter((n) => n.endsWith('.bak')).length, 0);

      // Forbidden account skip guard + explicit VALIDATION_REQUIRED stop guard
      const betaRec = readAccountRecord(acc2.id, storeOpts).account;
      betaRec.quota = { ...(betaRec.quota || {}), is_forbidden: true };
      writeAccountRecord(acc2.id, betaRec, storeOpts);
      let denialSummaryCalls = 0;
      const denialRes = await refreshAllQuotasLive({
        ...storeOpts,
        skipCredRead: true,
        singleFlight: false,
        force: true,
        interAccountDelayMs: 0,
        nowFn: () => nowMs + 120000,
        fetchFn: async (url) => {
          const u = String(url);
          if (u.includes(':loadCodeAssist')) return { ok: true, status: 200, text: async () => '{}' };
          if (u.includes(':fetchAvailableModels')) {
            return {
              ok: false,
              status: 403,
              text: async () => JSON.stringify({ error: { message: 'Verify your account', details: [{ reason: 'VALIDATION_REQUIRED' }] } }),
            };
          }
          if (u.includes(':retrieveUserQuotaSummary')) {
            denialSummaryCalls += 1;
            return { ok: false, status: 403, text: async () => '{}' };
          }
          return { ok: false, status: 404, text: async () => '{}' };
        },
      });
      assert.equal(denialRes.skippedCount, 2, 'Forbidden + VALIDATION_REQUIRED accounts must both be skipped cleanly');
      assert.equal(denialSummaryCalls, 0, 'Must NOT call retrieveUserQuotaSummary after VALIDATION_REQUIRED 403');

      // Zero PII / secret leaks in RPC response
      const serialized = JSON.stringify(rpcRes);
      assert.equal(serialized.includes('@'), false, 'refresh-live leaked @');
      for (const needle of ['access_token', 'refresh_token', 'ya29.', '1//', 'GOCSPX-']) {
        assert.equal(serialized.includes(needle), false, `refresh-live leaked ${needle}`);
      }

      // Verify weekly-only fresh cache beats older usage history & never steals Claude 3p-5h
      fs.writeFileSync(
        path.join(storeOpts.usageMonitorDataDir, 'account_quota_history.json'),
        JSON.stringify({
          accounts: {
            [acc2.email]: {
              updatedAtMs: nowMs - 60000,
              pools: { Gemini: { points: [[nowMs - 60000, 12, 34]] } },
            },
          },
        }),
        'utf8'
      );
      fs.writeFileSync(
        path.join(storeOpts.cacheDir, `${sha256Hex(acc2.email)}.json`),
        JSON.stringify({
          version: 2,
          updatedAt: nowMs,
          payload: {
            quota_summary: {
              groups: [
                {
                  displayName: 'Gemini Models',
                  buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 1, resetTime: future7d }],
                },
                {
                  displayName: 'Claude and GPT models',
                  buckets: [{ bucketId: '3p-5h', window: '5h', remainingFraction: 1 }],
                },
              ],
            },
          },
        }),
        'utf8'
      );
      const weeklyOnlyListed = await listAccounts({ ...storeOpts, nowMs, skipCredRead: true });
      const weeklyOnlyBeta = weeklyOnlyListed.accounts.find((a) => a.id === acc2.id);
      assert.equal(weeklyOnlyBeta.quotaWeekly, 100, 'Newer weekly-only cache must not be overwritten by older usage history');
      assert.equal(weeklyOnlyBeta.quota5h, null, 'Weekly-only Gemini cache must not steal 3p-5h or stale history');

      return 'Cockpit Tools headers/metadata, maxInFlight=1, aicode-consumers filter, FREE skip, 60s TTL, forbidden/VALIDATION_REQUIRED guards & zero leaks verified';
    });

    // 11. Account ordering persistence & edge cases (store layer)
    await runCheck('11. Account ordering persistence, edge cases, add/delete & switch parity', async () => {
      // A) Empty store (0 accounts)
      const emptyDir = path.join(tmpRoot, 'order-empty');
      const emptyFixture = createTempCockpitFixture(emptyDir);
      {
        const db = new DatabaseSync(emptyFixture.storeOpts.sqlitePath);
        db.exec('DELETE FROM summaries');
        db.close();
      }
      assert.deepEqual(getAccountOrder(emptyFixture.storeOpts), []);
      assert.deepEqual((await listAccounts({ ...emptyFixture.storeOpts, skipCredRead: true })).accounts, []);
      assert.deepEqual(setAccountOrder([], emptyFixture.storeOpts).order, []);
      assert.deepEqual(setAccountOrder(['ghost-id'], emptyFixture.storeOpts).order, []);

      // B) Single-account store
      const singleDir = path.join(tmpRoot, 'order-single');
      const singleFixture = createTempCockpitFixture(singleDir);
      {
        const db = new DatabaseSync(singleFixture.storeOpts.sqlitePath);
        db.prepare('DELETE FROM summaries WHERE account_id = ?').run(singleFixture.acc2.id);
        db.close();
      }
      assert.deepEqual(setAccountOrder([singleFixture.acc1.id], singleFixture.storeOpts).order, [singleFixture.acc1.id]);
      const singleListed = await listAccounts({ ...singleFixture.storeOpts, skipCredRead: true });
      assert.deepEqual(singleListed.accounts.map((a) => a.id), [singleFixture.acc1.id]);
      assert.equal(singleListed.activeId, singleFixture.acc1.id);
      assert.equal(singleListed.accounts[0].isCurrent, true);

      // C) Multi-account store (3 accounts -> add 4th -> delete 2nd -> switch active -> reset)
      const multiDir = path.join(tmpRoot, 'order-multi');
      const { storeOpts, acc1, acc2, nowSec } = createTempCockpitFixture(multiDir);
      const acc3 = {
        id: 'acc-gamma-003',
        email: 'gamma.dev@example.com',
        disabled: false,
        last_used: nowSec - 700,
        token: {
          access_token: 'ya29.test-access-gamma',
          refresh_token: '1//test-refresh-gamma',
          expires_in: 3600,
          expiry_timestamp: nowSec + 3600,
          token_type: 'Bearer',
          email: 'gamma.dev@example.com',
        },
        quota: { subscription_tier: 'g1-pro-tier' },
      };
      writeAccountRecord(acc3.id, acc3, storeOpts);
      {
        const db = new DatabaseSync(storeOpts.sqlitePath);
        db.prepare(
          'INSERT INTO summaries (source, position, account_id, email, created_at, last_used, plan_type) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run('antigravity', 2, acc3.id, acc3.email, nowSec - 800, acc3.last_used, 'g1-pro-tier');
        db.close();
      }

      // Seed custom label & config to prove ordering never clobbers them
      setLabel(acc2.id, 'Beta Custom', storeOpts);
      setConfig({ compactRows: true }, storeOpts);

      const initialListed = await listAccounts({ ...storeOpts, skipCredRead: true });
      assert.deepEqual(initialListed.accounts.map((a) => a.id), [acc1.id, acc2.id, acc3.id]);
      assert.equal(initialListed.activeId, acc1.id);

      // Save reversed/custom order and verify atomic persistence + activeId stability
      const saved1 = setAccountOrder([acc3.id, acc1.id, acc2.id], storeOpts);
      assert.deepEqual(saved1.order, [acc3.id, acc1.id, acc2.id]);
      assert.ok(fs.existsSync(storeOpts.orderFile), 'orderFile must be persisted to disk');
      const cfgDirFiles = fs.readdirSync(path.dirname(storeOpts.orderFile));
      assert.equal(cfgDirFiles.some((n) => n.endsWith('.tmp') || n.endsWith('.bak')), false, 'No temp/bak files left behind');
      assert.deepEqual(getAccountOrder(storeOpts), [acc3.id, acc1.id, acc2.id]);

      const reloaded1 = await listAccounts({ ...storeOpts, skipCredRead: true });
      assert.deepEqual(reloaded1.accounts.map((a) => a.id), [acc3.id, acc1.id, acc2.id]);
      assert.equal(reloaded1.activeId, acc1.id, 'Reordering must not change activeId');
      assert.deepEqual(
        reloaded1.accounts.map((a) => a.isCurrent),
        [false, true, false],
        'Only activeId should remain isCurrent after reorder'
      );
      assert.equal(reloaded1.accounts.find((a) => a.id === acc2.id)?.label, 'Beta Custom', 'Custom label preserved');
      assert.equal(reloaded1.config.compactRows, true, 'Config preserved');

      // Duplicates (first wins), unknown IDs dropped, omitted known IDs appended deterministically
      const saved2 = setAccountOrder([acc2.id, 'unknown-999', acc2.id, acc3.id], storeOpts);
      assert.deepEqual(saved2.order, [acc2.id, acc3.id, acc1.id]);
      assert.deepEqual(
        (await listAccounts({ ...storeOpts, skipCredRead: true })).accounts.map((a) => a.id),
        [acc2.id, acc3.id, acc1.id]
      );

      // Newly added account (acc4) appends deterministically after saved order
      const acc4 = {
        id: 'acc-delta-004',
        email: 'delta.new@example.com',
        disabled: false,
        last_used: nowSec - 50,
        token: {
          access_token: 'ya29.test-access-delta',
          refresh_token: '1//test-refresh-delta',
          expires_in: 3600,
          expiry_timestamp: nowSec + 3600,
          token_type: 'Bearer',
          email: 'delta.new@example.com',
        },
        quota: { subscription_tier: 'g1-free-tier' },
      };
      writeAccountRecord(acc4.id, acc4, storeOpts);
      {
        const db = new DatabaseSync(storeOpts.sqlitePath);
        db.prepare(
          'INSERT INTO summaries (source, position, account_id, email, created_at, last_used, plan_type) VALUES (?, ?, ?, ?, ?, ?, ?)'
        ).run('antigravity', 3, acc4.id, acc4.email, nowSec - 700, acc4.last_used, 'g1-free-tier');
        db.close();
      }
      assert.deepEqual(
        (await listAccounts({ ...storeOpts, skipCredRead: true })).accounts.map((a) => a.id),
        [acc2.id, acc3.id, acc1.id, acc4.id],
        'Newly added account must appear deterministically after saved order'
      );

      // Deleted account (acc2) ignored cleanly on read and cleaned up on next write
      {
        const db = new DatabaseSync(storeOpts.sqlitePath);
        db.prepare('DELETE FROM summaries WHERE account_id = ?').run(acc2.id);
        db.close();
      }
      const afterDelete = await listAccounts({ ...storeOpts, skipCredRead: true });
      assert.deepEqual(
        afterDelete.accounts.map((a) => a.id),
        [acc3.id, acc1.id, acc4.id],
        'Deleted account in saved order must be ignored cleanly'
      );
      const cleanedSave = setAccountOrder([acc4.id, acc3.id, acc2.id, acc1.id], storeOpts);
      assert.deepEqual(cleanedSave.order, [acc4.id, acc3.id, acc1.id], 'Deleted account must be pruned on write');

      // Active account switching after reorder preserves custom order
      const switchRes = await switchAccountNative(acc3.id, {
        ...storeOpts,
        nowFn: () => nowSec * 1000,
        launchOnSwitch: false,
        credWriteFn: async () => {},
        relaunchFn: async () => {},
      });
      assert.equal(switchRes.ok, true);
      const afterSwitch = await listAccounts({ ...storeOpts, skipCredRead: true });
      assert.equal(afterSwitch.activeId, acc3.id, 'Active account should switch to acc3');
      assert.deepEqual(
        afterSwitch.accounts.map((a) => a.id),
        [acc4.id, acc3.id, acc1.id],
        'Custom order must persist across account switches'
      );
      assert.deepEqual(afterSwitch.accounts.map((a) => a.isCurrent), [false, true, false]);

      // Validation & security: invalid inputs throw and MUST NOT mutate orderFile on disk
      const beforeInvalidRaw = fs.readFileSync(storeOpts.orderFile, 'utf8');
      const invalidPayloads = [
        null,
        undefined,
        'acc-alpha-001',
        { order: [acc1.id] },
        [123],
        [null],
        [''],
        ['   '],
        ['../etc/passwd'],
        ['acc\\bad'],
        ['<script>alert(1)</script>'],
        ['acc\u0000null'],
        Array.from({ length: 257 }, (_, i) => `acc-${i}`),
      ];
      for (const bad of invalidPayloads) {
        assert.throws(() => setAccountOrder(bad, storeOpts), `Expected setAccountOrder to reject ${JSON.stringify(bad)?.slice(0, 40)}`);
      }
      assert.equal(fs.readFileSync(storeOpts.orderFile, 'utf8'), beforeInvalidRaw, 'Invalid inputs must not mutate orderFile');

      // applyAccountOrder pure helper edge cases
      assert.deepEqual(applyAccountOrder([], ['a']), []);
      assert.deepEqual(applyAccountOrder([{ id: 'a' }], ['b']), [{ id: 'a' }]);
      assert.deepEqual(
        applyAccountOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }], ['c', 'ghost', 'c', 42, 'a']).map((x) => x.id),
        ['c', 'a', 'b']
      );

      // Corrupt orderFile falls back cleanly to SQLite order
      fs.writeFileSync(storeOpts.orderFile, '{not-valid-json', 'utf8');
      assert.deepEqual(getAccountOrder(storeOpts), []);
      assert.deepEqual(
        (await listAccounts({ ...storeOpts, skipCredRead: true })).accounts.map((a) => a.id),
        [acc1.id, acc3.id, acc4.id]
      );

      // Explicit empty array [] reset
      setAccountOrder([acc4.id, acc1.id, acc3.id], storeOpts);
      assert.deepEqual(setAccountOrder([], storeOpts).order, []);
      assert.deepEqual(
        (await listAccounts({ ...storeOpts, skipCredRead: true })).accounts.map((a) => a.id),
        [acc1.id, acc3.id, acc4.id],
        'Empty array reset must restore default SQLite order'
      );

      return 'Empty/single/multi ordering, dedup/unknown/partial, add/delete, switch parity, corrupt fallback, [] reset & validation verified';
    });

    // 12. RPC reorder-accounts, multi-session broadcast, anti-self-echo & security
    await runCheck('12. RPC reorder-accounts, multi-window broadcast, watch sig & security', async () => {
      const rpcDir = path.join(tmpRoot, 'order-rpc');
      const { storeOpts, acc1, acc2 } = createTempCockpitFixture(rpcDir);
      const opts = { storeOpts: { ...storeOpts, skipCredRead: true } };

      // Valid RPC with nested payload.accountIds
      const r1 = await handleRpcRequest(
        { action: 'reorder-accounts', payload: { accountIds: [acc2.id, acc1.id] } },
        opts
      );
      assert.equal(r1.ok, true);
      assert.deepEqual(r1.order, [acc2.id, acc1.id]);
      assert.deepEqual(r1.accounts.map((a) => a.id), [acc2.id, acc1.id]);
      assert.equal(r1.activeId, acc1.id);

      // Subsequent list-accounts, refresh-cache, set-label all honor persisted order
      const rList = await handleRpcRequest({ action: 'list-accounts' }, opts);
      assert.deepEqual(rList.accounts.map((a) => a.id), [acc2.id, acc1.id]);
      const rCache = await handleRpcRequest({ action: 'refresh-cache' }, opts);
      assert.deepEqual(rCache.accounts.map((a) => a.id), [acc2.id, acc1.id]);
      const rLabel = await handleRpcRequest(
        { action: 'set-label', payload: { accountId: acc2.id, label: 'First Now' } },
        opts
      );
      assert.equal(rLabel.ok, true);
      assert.deepEqual(rLabel.accounts.map((a) => a.id), [acc2.id, acc1.id]);
      assert.equal(rLabel.accounts[0].label, 'First Now');

      // Top-level accountIds also supported
      const rTop = await handleRpcRequest({ action: 'reorder-accounts', accountIds: [acc1.id, acc2.id] }, opts);
      assert.equal(rTop.ok, true);
      assert.deepEqual(rTop.accounts.map((a) => a.id), [acc1.id, acc2.id]);

      // Invalid payloads return { ok: false, error }, never throw, never leak secrets/emails, never touch disk
      const diskBefore = fs.readFileSync(storeOpts.orderFile, 'utf8');
      for (const badPayload of [
        { action: 'reorder-accounts' },
        { action: 'reorder-accounts', payload: { accountIds: 'not-an-array' } },
        { action: 'reorder-accounts', payload: { accountIds: ['<img src=x onerror=alert(1)>'] } },
        { action: 'reorder-accounts', payload: { accountIds: ['../secret'] } },
        { action: 'reorder-accounts', payload: { accountIds: ['user@example.com/bad'] } },
        { action: 'reorder-accounts', payload: { accountIds: ['ya29.supersecret123456/bad'] } },
        { action: 'reorder-accounts', payload: { accountIds: Array.from({ length: 257 }, (_, i) => `id-${i}`) } },
      ]) {
        const res = await handleRpcRequest(badPayload, opts);
        assert.equal(res.ok, false, `Expected ok=false for ${JSON.stringify(badPayload).slice(0, 60)}`);
        assert.equal(typeof res.error, 'string');
        const ser = JSON.stringify(res);
        assert.equal(ser.includes('@'), false, 'Error leaked @');
        assert.equal(ser.includes('ya29.'), false, 'Error leaked token');
      }
      assert.equal(fs.readFileSync(storeOpts.orderFile, 'utf8'), diskBefore, 'Failed RPC must not alter orderFile');

      // Watch signature changes when orderFile changes on disk
      const daemon = new AccountSwitcherDaemon({ storeOpts: { ...storeOpts, skipCredRead: true } });
      daemon.running = true;
      const sigBefore = daemon._computeWatchFilesSignature();
      setAccountOrder([acc2.id, acc1.id], storeOpts);
      const sigAfter = daemon._computeWatchFilesSignature();
      assert.notEqual(sigBefore, sigAfter, '_computeWatchFilesSignature must detect orderFile changes');

      // Multi-session broadcast & anti-self-echo via _handleBindingCall
      const originEvals = [];
      const otherEvals = [];
      const makeMockEntry = (sink) => ({
        mainFrameId: 'frame-main',
        contextFrames: new Map([[1, { frameId: 'frame-main', isDefault: true, type: 'default' }]]),
        rpcCompletedCount: 0,
        session: {
          closed: false,
          evaluate: async (expr) => {
            sink.push(expr);
            return undefined;
          },
          close: () => {},
        },
      });
      const originEntry = makeMockEntry(originEvals);
      const otherEntry = makeMockEntry(otherEvals);
      daemon.sessions.set('ws://origin', originEntry);
      daemon.sessions.set('ws://other', otherEntry);
      daemon._lastWatchSig = daemon._computeWatchFilesSignature();

      await daemon._handleBindingCall(originEntry, {
        name: BINDING_NAME,
        executionContextId: 1,
        payload: JSON.stringify({
          id: 'req-reorder-1',
          action: 'reorder-accounts',
          payload: { accountIds: [acc1.id, acc2.id] },
        }),
      });
      assert.equal(originEvals.length, 1, 'Origin session should receive RPC resolve');
      assert.ok(originEvals[0].includes(RESOLVE_FN) && originEvals[0].includes('"ok":true'), 'Origin resolve payload invalid');
      assert.equal(otherEvals.length, 1, 'Other session should receive live broadcast');
      assert.ok(otherEvals[0].includes(UPDATE_FN) && otherEvals[0].includes(acc1.id), 'Broadcast payload missing UPDATE_FN/accounts');

      // Anti-self-echo: immediate _pushUpdatesIfFilesChanged() must not re-broadcast
      await daemon._pushUpdatesIfFilesChanged();
      assert.equal(otherEvals.length, 1, 'In-daemon reorder must refresh _lastWatchSig and avoid self-echo broadcast');

      // Invalid binding call must resolve ok=false to origin and send ZERO broadcasts to other sessions
      await daemon._handleBindingCall(originEntry, {
        name: BINDING_NAME,
        executionContextId: 1,
        payload: JSON.stringify({
          id: 'req-reorder-bad',
          action: 'reorder-accounts',
          payload: { accountIds: ['../evil'] },
        }),
      });
      assert.equal(originEvals.length, 2);
      assert.ok(originEvals[1].includes('"ok":false'));
      assert.equal(otherEvals.length, 1, 'Failed reorder RPC must NOT broadcast to other sessions');

      return 'RPC reorder-accounts, invalid rejection/redaction, watch sig, multi-session broadcast & anti-self-echo verified';
    });

    // 13. UI reorder static audit + live CDP interactive verification (non-destructive)
    await runCheck('13. UI reorder static audit & live CDP drag/move/keyboard/edit/rollback verification', async () => {
      const uiSrc = fs.readFileSync(path.join(DAEMON_DIR, 'ui-client.js'), 'utf8');
      for (const token of [
        'ag-as-drag-handle',
        'ag-as-move-group',
        'ag-as-move-btn',
        'is-reorderable',
        'is-dragging-list',
        'is-dragging',
        'is-drop-before',
        'is-drop-after',
        'reorder-accounts',
        'suppressRowClickUntil',
        'suppressOutsideClickUntil',
        'cancelDrag',
        'capturePopoverFocus',
        'restorePopoverFocus',
        'reorderAccounts',
        'moveAccount',
      ]) {
        assert.ok(uiSrc.includes(token), `ui-client.js missing reorder symbol/token: ${token}`);
      }

      const port = discoverActivePort();
      assert.ok(port, 'Antigravity DevToolsActivePort not found');
      const targetsRes = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(3000),
      });
      const targets = await targetsRes.json();
      const eligible = targets.filter(isEligibleTarget);
      assert.ok(eligible.length >= 1, 'No eligible Antigravity targets');

      let ranInteractive = false;
      let interactiveSummary = '';
      for (const target of eligible) {
        const session = await CdpSession.connect(target.webSocketDebuggerUrl, 4000);
        const pageExceptions = [];
        try {
          session.on('Runtime.exceptionThrown', (params) => {
            pageExceptions.push(params?.exceptionDetails?.text || 'exception');
          });
          await session.send('Runtime.enable', {}, 4000);

          const res = await session.evaluate(
            `(async () => {
              const isHost = Boolean(document.body && (document.body.classList.contains('theme-standalone') || document.body.classList.contains('monaco-workbench') || document.querySelector('[data-testid="sidebar-split"], div[role="navigation"][aria-label="Sidebar"], .monaco-workbench')));
              if (!isHost || !window.__agAccountSwitcherUi) return { isHost: false };

              const api = window.__agAccountSwitcherUi;
              const origCall = window.__agAccountSwitcherCall;
              const flushTick = () => new Promise((resolve) => {
                const mc = new MessageChannel();
                mc.port1.onmessage = () => resolve();
                mc.port2.postMessage(null);
              });
              const waitTick = async (ms = 0) => {
                if (ms > 0) {
                  await new Promise((r) => setTimeout(r, ms));
                }
                await flushTick();
                await flushTick();
              };
              const scheduleMock = (delayMs, fn) => {
                if (delayMs > 0) setTimeout(fn, delayMs);
                else queueMicrotask(fn);
              };
              const getDomIds = () =>
                Array.from(document.querySelectorAll('#ag-as-popover .ag-as-row')).map((r) => r.getAttribute('data-account-id'));

              let serverAccounts = [
                { id: 'qa-ord-1', label: 'Alpha', defaultLabel: 'Alpha', hasCustomLabel: false, isCurrent: true, disabled: false, tier: 'PRO', quota5h: 90, quotaWeekly: 80, reset5h: '3h', resetWeekly: '5d' },
                { id: 'qa-ord-2', label: 'Beta', defaultLabel: 'Beta', hasCustomLabel: false, isCurrent: false, disabled: false, tier: 'ULTRA', quota5h: 60, quotaWeekly: 70, reset5h: '2h', resetWeekly: '4d' },
                { id: 'qa-ord-3', label: 'Gamma', defaultLabel: 'Gamma', hasCustomLabel: false, isCurrent: false, disabled: false, tier: 'FREE', quota5h: 40, quotaWeekly: 50, reset5h: '1h', resetWeekly: '3d' },
              ];
              let failNextReorder = false;
              let reorderDelayMs = 0;
              const rpcLog = [];

              const reorderServer = (ids) => {
                const byId = new Map(serverAccounts.map((a) => [a.id, a]));
                const next = [];
                const seen = new Set();
                for (const id of ids) {
                  if (byId.has(id) && !seen.has(id)) {
                    seen.add(id);
                    next.push(byId.get(id));
                  }
                }
                for (const a of serverAccounts) {
                  if (!seen.has(a.id)) next.push(a);
                }
                serverAccounts = next;
              };

              window.__agAccountSwitcherCall = (raw) => {
                const msg = JSON.parse(raw);
                rpcLog.push({ action: msg.action, payload: msg.payload });
                const respond = (result) => {
                  if (typeof window.__agAccountSwitcherResolve === 'function') {
                    window.__agAccountSwitcherResolve(msg.id, JSON.stringify(result));
                  }
                };
                if (msg.action === 'list-accounts' || msg.action === 'refresh-cache') {
                  scheduleMock(0, () => respond({ ok: true, accounts: serverAccounts.slice(), activeId: 'qa-ord-1' }));
                } else if (msg.action === 'reorder-accounts') {
                  const delay = reorderDelayMs;
                  const shouldFail = failNextReorder;
                  failNextReorder = false;
                  scheduleMock(delay, () => {
                    if (shouldFail) {
                      respond({ ok: false, error: 'Disk write failed (simulated)' });
                    } else {
                      reorderServer(msg.payload?.accountIds || []);
                      respond({ ok: true, order: serverAccounts.map((a) => a.id), accounts: serverAccounts.slice(), activeId: 'qa-ord-1' });
                    }
                  });
                } else if (msg.action === 'switch-account') {
                  scheduleMock(0, () => respond({ ok: false, error: 'mock-switch-intercepted' }));
                } else {
                  scheduleMock(0, () => respond({ ok: true, accounts: serverAccounts.slice(), activeId: 'qa-ord-1' }));
                }
              };

              try {
                // Inject synthetic 3-account state and open popover
                window.__agAccountSwitcherOnUpdate({ ok: true, accounts: serverAccounts.slice(), activeId: 'qa-ord-1' });
                api.openPopover();
                await waitTick();

                const initialDom = getDomIds();
                const firstUpDisabled = Boolean(document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-1"] .ag-as-move-btn[data-dir="up"]')?.disabled);
                const lastDownDisabled = Boolean(document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-3"] .ag-as-move-btn[data-dir="down"]')?.disabled);
                const handleCount = document.querySelectorAll('#ag-as-popover .ag-as-drag-handle').length;

                // 1) Accessible up button click on row 2 (qa-ord-2 -> top)
                document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-2"] .ag-as-move-btn[data-dir="up"]').click();
                const afterUpOptimistic = getDomIds();
                await waitTick();
                const afterUpConfirmed = getDomIds();

                // 2) Keyboard ArrowDown on qa-ord-2 drag handle -> back to index 1
                const handle2 = document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-2"] .ag-as-drag-handle');
                handle2.focus();
                handle2.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
                await waitTick();
                const afterKeyDown = getDomIds();
                const focusPreservedOnHandle = Boolean(
                  document.activeElement &&
                  document.activeElement.classList.contains('ag-as-drag-handle') &&
                  document.activeElement.closest('.ag-as-row')?.getAttribute('data-account-id') === 'qa-ord-2'
                );

                // 3) Alt+ArrowUp on .ag-as-row-main of qa-ord-3 -> index 1
                const main3 = document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-3"] .ag-as-row-main');
                main3.focus();
                main3.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', altKey: true, bubbles: true, cancelable: true }));
                await waitTick();
                const afterAltUp = getDomIds(); // [qa-ord-1, qa-ord-3, qa-ord-2]

                // 4) Pointer drag-and-drop on .ag-as-row-main (qa-ord-1 down to bottom) + click suppression
                const switchesBeforeDrag = rpcLog.filter((r) => r.action === 'switch-account').length;
                const row1 = document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-1"]');
                const rowLast = document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-2"]');
                const main1 = row1.querySelector('.ag-as-row-main');
                const r1 = row1.getBoundingClientRect();
                const rL = rowLast.getBoundingClientRect();
                main1.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 11, pointerType: 'mouse', button: 0, clientX: r1.left + 20, clientY: r1.top + r1.height / 2, bubbles: true }));
                window.dispatchEvent(new PointerEvent('pointermove', { pointerId: 11, pointerType: 'mouse', button: 0, clientX: r1.left + 20, clientY: rL.bottom - 2, bubbles: true }));
                const draggingClassActive = Boolean(document.getElementById('ag-as-popover')?.classList.contains('is-dragging-list'));
                const dropIndicatorActive = Boolean(document.querySelector('#ag-as-popover .ag-as-row.is-drop-after, #ag-as-popover .ag-as-row.is-drop-before'));
                window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 11, pointerType: 'mouse', button: 0, clientX: r1.left + 20, clientY: rL.bottom - 2, bubbles: true }));
                // Immediate trailing click after drag must be suppressed (no switch-account)
                const main1After = document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-1"] .ag-as-row-main');
                main1After?.click();
                await waitTick();
                const afterDragIds = getDomIds(); // [qa-ord-3, qa-ord-2, qa-ord-1]
                const switchesAfterDrag = rpcLog.filter((r) => r.action === 'switch-account').length;

                // 5) Inline label edit disables drag handles & move buttons
                const editBtn3 = document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-3"] .ag-as-edit-btn');
                editBtn3.click();
                await waitTick();
                const editInputPresent = Boolean(document.querySelector('#ag-as-popover .ag-as-label-input'));
                const handlesAllDisabledDuringEdit = Array.from(document.querySelectorAll('#ag-as-popover .ag-as-drag-handle')).every((b) => b.disabled);
                const movesAllDisabledDuringEdit = Array.from(document.querySelectorAll('#ag-as-popover .ag-as-move-btn')).every((b) => b.disabled);
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
                await waitTick();
                const editClosedByEsc = !document.querySelector('#ag-as-popover .ag-as-label-input');

                // 6) API failure rollback + error toast
                const orderBeforeFail = getDomIds();
                failNextReorder = true;
                reorderDelayMs = 25;
                const failPromise = api.moveAccount('qa-ord-1', -1);
                const optimisticDuringFail = getDomIds();
                const failRes = await failPromise;
                await waitTick();
                const orderAfterFail = getDomIds();
                const errorToastShown = document.getElementById('ag-as-toast')?.getAttribute('data-tone') === 'error';
                reorderDelayMs = 0;

                // 7) Rapid consecutive reorders coalescing
                reorderDelayMs = 30;
                const pA = api.moveAccount('qa-ord-1', -1); // [qa-ord-3, qa-ord-1, qa-ord-2]
                const pB = api.moveAccount('qa-ord-1', -1); // [qa-ord-1, qa-ord-3, qa-ord-2]
                await Promise.all([pA, pB]);
                await waitTick();
                const afterCoalesceIds = getDomIds();
                reorderDelayMs = 0;

                // 8) Normal click on non-active row (after suppress window expires) triggers switch-account
                await waitTick(280);
                const switchesBeforeClick = rpcLog.filter((r) => r.action === 'switch-account').length;
                document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-ord-3"] .ag-as-row-main').click();
                await waitTick();
                const switchesAfterClick = rpcLog.filter((r) => r.action === 'switch-account').length;

                // 9) Single-account state hides drag handles and move buttons
                api.openPopover();
                await waitTick();
                serverAccounts = [serverAccounts[0]];
                window.__agAccountSwitcherOnUpdate({ ok: true, accounts: serverAccounts.slice(), activeId: serverAccounts[0].id });
                await waitTick();
                const singleHandles = document.querySelectorAll('#ag-as-popover .ag-as-drag-handle').length;
                const singleMoves = document.querySelectorAll('#ag-as-popover .ag-as-move-btn').length;

                return {
                  isHost: true,
                  initialDom,
                  firstUpDisabled,
                  lastDownDisabled,
                  handleCount,
                  afterUpOptimistic,
                  afterUpConfirmed,
                  afterKeyDown,
                  focusPreservedOnHandle,
                  afterAltUp,
                  draggingClassActive,
                  dropIndicatorActive,
                  afterDragIds,
                  dragTriggeredSwitch: switchesAfterDrag > switchesBeforeDrag,
                  editInputPresent,
                  handlesAllDisabledDuringEdit,
                  movesAllDisabledDuringEdit,
                  editClosedByEsc,
                  orderBeforeFail,
                  optimisticDuringFail,
                  failOk: failRes?.ok,
                  orderAfterFail,
                  errorToastShown,
                  afterCoalesceIds,
                  normalClickTriggeredSwitch: switchesAfterClick > switchesBeforeClick,
                  singleHandles,
                  singleMoves,
                };
              } finally {
                window.__agAccountSwitcherCall = origCall;
                api.closePopover();
                const toastNode = document.getElementById('ag-as-toast');
                if (toastNode && toastNode.parentNode) toastNode.parentNode.removeChild(toastNode);
                await api.refresh().catch(() => {});
              }
            })()`,
            true,
            20000
          );

          if (!res?.isHost) continue;
          ranInteractive = true;

          assert.deepEqual(res.initialDom, ['qa-ord-1', 'qa-ord-2', 'qa-ord-3']);
          assert.equal(res.firstUpDisabled, true, 'First row move-up must be disabled');
          assert.equal(res.lastDownDisabled, true, 'Last row move-down must be disabled');
          assert.equal(res.handleCount, 3, 'Expected 3 drag handles for 3 accounts');
          assert.deepEqual(res.afterUpOptimistic, ['qa-ord-2', 'qa-ord-1', 'qa-ord-3'], 'Move-up must reorder optimistically');
          assert.deepEqual(res.afterUpConfirmed, ['qa-ord-2', 'qa-ord-1', 'qa-ord-3'], 'Move-up must persist after RPC');
          assert.deepEqual(res.afterKeyDown, ['qa-ord-1', 'qa-ord-2', 'qa-ord-3'], 'ArrowDown on drag handle must move row down');
          assert.equal(res.focusPreservedOnHandle, true, 'Keyboard reorder must restore focus to moved row drag handle');
          assert.deepEqual(res.afterAltUp, ['qa-ord-1', 'qa-ord-3', 'qa-ord-2'], 'Alt+ArrowUp on row-main must move row up');
          assert.equal(res.draggingClassActive, true, 'Pointer drag must set .is-dragging-list on popover');
          assert.equal(res.dropIndicatorActive, true, 'Pointer drag must render drop target indicator');
          assert.deepEqual(res.afterDragIds, ['qa-ord-3', 'qa-ord-2', 'qa-ord-1'], 'Pointer drag-drop must move row to bottom');
          assert.equal(res.dragTriggeredSwitch, false, 'Trailing click after drag must NOT trigger switch-account');
          assert.equal(res.editInputPresent, true, 'Inline label edit input did not mount');
          assert.equal(res.handlesAllDisabledDuringEdit, true, 'Drag handles must be disabled during inline label edit');
          assert.equal(res.movesAllDisabledDuringEdit, true, 'Move buttons must be disabled during inline label edit');
          assert.equal(res.editClosedByEsc, true, 'Escape must cancel inline label edit');
          assert.deepEqual(res.optimisticDuringFail, ['qa-ord-3', 'qa-ord-1', 'qa-ord-2'], 'Optimistic reorder did not apply before RPC failure');
          assert.equal(res.failOk, false, 'Simulated failure should return ok=false');
          assert.deepEqual(res.orderAfterFail, res.orderBeforeFail, 'Failed reorder must cleanly roll back to previous order');
          assert.equal(res.errorToastShown, true, 'Failed reorder must display error toast');
          assert.deepEqual(res.afterCoalesceIds, ['qa-ord-1', 'qa-ord-3', 'qa-ord-2'], 'Rapid consecutive reorders must coalesce cleanly');
          assert.equal(res.normalClickTriggeredSwitch, true, 'Normal click on non-active row must still trigger switch-account');
          assert.equal(res.singleHandles, 0, 'Single-account list must hide drag handles');
          assert.equal(res.singleMoves, 0, 'Single-account list must hide move buttons');
          assert.equal(pageExceptions.length, 0, `Page exceptions during interactive UI test: ${pageExceptions.join('; ')}`);

          interactiveSummary = 'Drag-drop, move buttons, Arrow/Alt+Arrow keyboard + focus, click-vs-drag guard, edit disable, rollback toast, coalescing & single-account hiding verified';
          break;
        } finally {
          session.close();
        }
      }

      assert.ok(ranInteractive, 'No eligible live Antigravity host found for interactive UI reorder verification');
      return interactiveSummary;
    });

    // 14. Default quota sorting (5h DESC -> 7d DESC) + hidden accounts persistence & RPC broadcast
    await runCheck('14. Default 5h->7d quota sorting & hidden accounts store/RPC/broadcast', async () => {
      // A) Pure comparator & default sort unit checks
      const sample = [
        { id: 'full-low-wk', quota5h: 100, quotaWeekly: 40, disabled: false },
        { id: 'mid-high-wk', quota5h: 80, quotaWeekly: 100, disabled: false },
        { id: 'full-high-wk', quota5h: 100, quotaWeekly: 95, disabled: false },
        { id: 'disabled-full', quota5h: 100, quotaWeekly: 100, disabled: true },
        { id: 'null-5h', quota5h: null, quotaWeekly: 100, disabled: false },
        { id: 'zero-5h', quota5h: 0, quotaWeekly: 90, disabled: false },
        { id: 'full-mid-wk', quota5h: 100, quotaWeekly: 70, disabled: false },
        { id: 'mid-low-wk', quota5h: 80, quotaWeekly: 55, disabled: false },
      ];
      assert.deepEqual(
        sortAccountsByDefaultQuota(sample).map((x) => x.id),
        [
          'full-high-wk',
          'full-mid-wk',
          'full-low-wk',
          'mid-high-wk',
          'mid-low-wk',
          'zero-5h',
          'null-5h',
          'disabled-full',
        ],
        'Default quota sort must rank 5h DESC (full 100% first), then 7d DESC, then null, then disabled'
      );
      assert.equal(
        compareAccountsByQuota({ quota5h: 100, quotaWeekly: 80 }, { quota5h: 100, quotaWeekly: 80 }),
        0,
        'Equal 5h and 7d must tie-break stably'
      );

      // B) End-to-end fixture with 4 accounts: all 5h=100% sorted by 7d DESC, plus mixed 5h
      const sortDir = path.join(tmpRoot, 'quota-sort-hidden');
      const { storeOpts, acc1, acc2, nowSec } = createTempCockpitFixture(sortDir);
      const makeAcc = (id, email, tier) => ({
        id,
        email,
        disabled: false,
        last_used: nowSec - 200,
        token: {
          access_token: `ya29.test-${id}`,
          refresh_token: `1//test-${id}`,
          expires_in: 3600,
          expiry_timestamp: nowSec + 3600,
          token_type: 'Bearer',
          email,
        },
        quota: { subscription_tier: tier },
      });
      const acc3 = makeAcc('acc-gamma-003', 'gamma.sort@example.com', 'g1-pro-tier');
      const acc4 = makeAcc('acc-delta-004', 'delta.sort@example.com', 'g1-pro-tier');
      writeAccountRecord(acc3.id, acc3, storeOpts);
      writeAccountRecord(acc4.id, acc4, storeOpts);
      {
        const db = new DatabaseSync(storeOpts.sqlitePath);
        const ins = db.prepare(
          'INSERT INTO summaries (source, position, account_id, email, created_at, last_used, plan_type) VALUES (?, ?, ?, ?, ?, ?, ?)'
        );
        ins.run('antigravity', 2, acc3.id, acc3.email, nowSec - 800, acc3.last_used, 'g1-pro-tier');
        ins.run('antigravity', 3, acc4.id, acc4.email, nowSec - 700, acc4.last_used, 'g1-pro-tier');
        db.close();
      }
      const writeCache = (email, f5, fW) => {
        const hash = sha256Hex(email.trim().toLowerCase());
        fs.writeFileSync(
          path.join(storeOpts.cacheDir, `${hash}.json`),
          JSON.stringify({
            updatedAt: nowSec,
            payload: {
              quota_summary: {
                groups: [
                  {
                    displayName: 'Gemini Pro',
                    buckets: [
                      { window: '5h', remainingFraction: f5, resetTime: new Date((nowSec + 7200) * 1000).toISOString() },
                      { window: 'weekly', remainingFraction: fW, resetTime: new Date((nowSec + 432000) * 1000).toISOString() },
                    ],
                  },
                ],
              },
            },
          }),
          'utf8'
        );
      };
      // acc1: 100% / 45%, acc2: 75% / 99%, acc3: 100% / 92%, acc4: 100% / 70%
      writeCache(acc1.email, 1.0, 0.45);
      writeCache(acc2.email, 0.75, 0.99);
      writeCache(acc3.email, 1.0, 0.92);
      writeCache(acc4.email, 1.0, 0.70);

      const defaultListed = await listAccounts({ ...storeOpts, nowMs: nowSec * 1000, skipCredRead: true });
      assert.equal(defaultListed.hasCustomOrder, false, 'hasCustomOrder must be false without saved order');
      assert.deepEqual(
        defaultListed.accounts.map((a) => a.id),
        [acc3.id, acc4.id, acc1.id, acc2.id],
        'Default listAccounts must sort 5h=100% accounts by 7d DESC (92 -> 70 -> 45), then 5h=75%'
      );
      assert.deepEqual(defaultListed.hiddenIds, []);
      assert.equal(defaultListed.accounts.every((a) => a.hidden === false), true);

      // Manual override still works, and [] reset returns to 5h->7d quota order
      setAccountOrder([acc2.id, acc1.id, acc4.id, acc3.id], storeOpts);
      const customListed = await listAccounts({ ...storeOpts, nowMs: nowSec * 1000, skipCredRead: true });
      assert.equal(customListed.hasCustomOrder, true);
      assert.deepEqual(customListed.accounts.map((a) => a.id), [acc2.id, acc1.id, acc4.id, acc3.id]);
      setAccountOrder([], storeOpts);
      const resetListed = await listAccounts({ ...storeOpts, nowMs: nowSec * 1000, skipCredRead: true });
      assert.equal(resetListed.hasCustomOrder, false);
      assert.deepEqual(resetListed.accounts.map((a) => a.id), [acc3.id, acc4.id, acc1.id, acc2.id]);

      // C) Hidden accounts store CRUD, corrupt fallback & validation
      assert.deepEqual(getHiddenAccounts(storeOpts), []);
      const h1 = setAccountHidden(acc2.id, true, storeOpts);
      assert.equal(h1.hidden, true);
      assert.deepEqual(h1.hiddenIds, [acc2.id]);
      assert.ok(fs.existsSync(storeOpts.hiddenFile), 'hiddenFile must be persisted atomically');

      const withHidden = await listAccounts({ ...storeOpts, nowMs: nowSec * 1000, skipCredRead: true });
      assert.deepEqual(withHidden.hiddenIds, [acc2.id]);
      assert.equal(withHidden.accounts.find((a) => a.id === acc2.id)?.hidden, true);
      assert.equal(withHidden.accounts.find((a) => a.id === acc3.id)?.hidden, false);

      setHiddenAccounts([acc4.id, acc2.id, acc4.id], storeOpts);
      assert.deepEqual(getHiddenAccounts(storeOpts), [acc4.id, acc2.id]);
      setAccountHidden(acc4.id, false, storeOpts);
      assert.deepEqual(getHiddenAccounts(storeOpts), [acc2.id]);

      const hiddenDiskBefore = fs.readFileSync(storeOpts.hiddenFile, 'utf8');
      for (const bad of [
        ['../evil', true],
        ['', true],
        [acc1.id, 'yes'],
        [acc1.id, 1],
        [acc1.id, null],
      ]) {
        assert.throws(() => setAccountHidden(bad[0], bad[1], storeOpts));
      }
      assert.equal(fs.readFileSync(storeOpts.hiddenFile, 'utf8'), hiddenDiskBefore, 'Invalid setAccountHidden must not alter disk');

      // Corrupt hiddenFile falls back cleanly
      fs.writeFileSync(storeOpts.hiddenFile, '{broken-json', 'utf8');
      assert.deepEqual(getHiddenAccounts(storeOpts), []);

      // D) RPC set-hidden, watch signature, multi-session broadcast & anti-self-echo
      const rpcOpts = { storeOpts: { ...storeOpts, nowMs: nowSec * 1000, skipCredRead: true } };
      const rHide = await handleRpcRequest(
        { action: 'set-hidden', payload: { accountId: acc1.id, hidden: true } },
        rpcOpts
      );
      assert.equal(rHide.ok, true);
      assert.equal(rHide.hidden, true);
      assert.deepEqual(rHide.hiddenIds, [acc1.id]);
      assert.equal(JSON.stringify(rHide).includes('@'), false, 'set-hidden RPC must not leak @');

      const rBadHide = await handleRpcRequest(
        { action: 'set-hidden', payload: { accountId: 'user@example.com/bad', hidden: true } },
        rpcOpts
      );
      assert.equal(rBadHide.ok, false);
      assert.equal(JSON.stringify(rBadHide).includes('@'), false, 'Failed set-hidden must redact @');

      const daemon = new AccountSwitcherDaemon({ storeOpts: { ...storeOpts, nowMs: nowSec * 1000, skipCredRead: true } });
      daemon.running = true;
      const sigBefore = daemon._computeWatchFilesSignature();
      setAccountHidden(acc2.id, true, storeOpts);
      const sigAfter = daemon._computeWatchFilesSignature();
      assert.notEqual(sigBefore, sigAfter, '_computeWatchFilesSignature must detect hiddenFile changes');

      const originEvals = [];
      const otherEvals = [];
      const makeEntry = (sink) => ({
        mainFrameId: 'frame-main',
        contextFrames: new Map([[1, { frameId: 'frame-main', isDefault: true, type: 'default' }]]),
        rpcCompletedCount: 0,
        session: { closed: false, evaluate: async (expr) => { sink.push(expr); }, close: () => {} },
      });
      const originEntry = makeEntry(originEvals);
      const otherEntry = makeEntry(otherEvals);
      daemon.sessions.set('ws://h-origin', originEntry);
      daemon.sessions.set('ws://h-other', otherEntry);
      daemon._lastWatchSig = daemon._computeWatchFilesSignature();

      await daemon._handleBindingCall(originEntry, {
        name: BINDING_NAME,
        executionContextId: 1,
        payload: JSON.stringify({
          id: 'req-hide-1',
          action: 'set-hidden',
          payload: { accountId: acc1.id, hidden: false },
        }),
      });
      assert.equal(originEvals.length, 1);
      assert.ok(originEvals[0].includes('"ok":true'));
      assert.equal(otherEvals.length, 1, 'Other session must receive set-hidden live broadcast');
      assert.ok(otherEvals[0].includes(UPDATE_FN));
      await daemon._pushUpdatesIfFilesChanged();
      assert.equal(otherEvals.length, 1, 'set-hidden must refresh _lastWatchSig to avoid self-echo');

      return 'Default 5h->7d quota sorting, custom order override/reset, hidden CRUD/validation, watch sig & broadcast verified';
    });

    // 15. Live CDP interactive verification: hide/unhide UX, hidden section & default 5h->7d sorting + Oto reset
    await runCheck('15. Live CDP interactive hide/unhide & default quota sort + Oto reset', async () => {
      const uiSrc = fs.readFileSync(path.join(DAEMON_DIR, 'ui-client.js'), 'utf8');
      for (const tok of [
        'ag-as-hide-btn',
        'ag-as-head-toggle',
        'ag-as-hidden-sep',
        'set-hidden',
        'toggle-hidden',
        'reset-order',
        'compareUiAccountsByQuota',
        'setAccountHidden',
        'resetOrder',
      ]) {
        assert.ok(uiSrc.includes(tok), `ui-client.js missing hide/sort token: ${tok}`);
      }

      const port = discoverActivePort();
      assert.ok(port, 'Antigravity DevToolsActivePort not found');
      const targetsRes = await fetch(`http://127.0.0.1:${port}/json/list`, {
        signal: AbortSignal.timeout(3000),
      });
      const targets = await targetsRes.json();
      const eligible = targets.filter(isEligibleTarget);
      assert.ok(eligible.length >= 1, 'No eligible Antigravity targets');

      let ranInteractive = false;
      for (const target of eligible) {
        const session = await CdpSession.connect(target.webSocketDebuggerUrl, 4000);
        const pageExceptions = [];
        try {
          session.on('Runtime.exceptionThrown', (params) => {
            pageExceptions.push(params?.exceptionDetails?.text || 'exception');
          });
          await session.send('Runtime.enable', {}, 4000);

          const res = await session.evaluate(
            `(async () => {
              const isHost = Boolean(document.body && (document.body.classList.contains('theme-standalone') || document.body.classList.contains('monaco-workbench') || document.querySelector('[data-testid="sidebar-split"], div[role="navigation"][aria-label="Sidebar"], .monaco-workbench')));
              if (!isHost || !window.__agAccountSwitcherUi) return { isHost: false };

              const api = window.__agAccountSwitcherUi;
              const origCall = window.__agAccountSwitcherCall;
              const flushTick = () => new Promise((resolve) => {
                const mc = new MessageChannel();
                mc.port1.onmessage = () => resolve();
                mc.port2.postMessage(null);
              });
              const waitTick = async () => {
                await flushTick();
                await flushTick();
              };
              const getVisibleIds = () =>
                Array.from(document.querySelectorAll('#ag-as-popover .ag-as-row:not(.is-hidden-row)')).map((r) => r.getAttribute('data-account-id'));
              const getHiddenIds = () =>
                Array.from(document.querySelectorAll('#ag-as-popover .ag-as-row.is-hidden-row')).map((r) => r.getAttribute('data-account-id'));

              const quotaRank = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : -1);
              const defaultSort = (list) => list.slice().sort((a, b) => {
                const q5 = quotaRank(b.quota5h) - quotaRank(a.quota5h);
                if (q5 !== 0) return q5;
                return quotaRank(b.quotaWeekly) - quotaRank(a.quotaWeekly);
              });

              let serverAccounts = [
                { id: 'qa-hs-1', label: 'FullLow', defaultLabel: 'FullLow', hasCustomLabel: false, isCurrent: true, hidden: false, disabled: false, tier: 'PRO', quota5h: 100, quotaWeekly: 40, reset5h: 'Hazır', resetWeekly: '5d' },
                { id: 'qa-hs-2', label: 'MidHigh', defaultLabel: 'MidHigh', hasCustomLabel: false, isCurrent: false, hidden: false, disabled: false, tier: 'PRO', quota5h: 65, quotaWeekly: 98, reset5h: '2h', resetWeekly: '6d' },
                { id: 'qa-hs-3', label: 'FullHigh', defaultLabel: 'FullHigh', hasCustomLabel: false, isCurrent: false, hidden: false, disabled: false, tier: 'ULTRA', quota5h: 100, quotaWeekly: 95, reset5h: 'Hazır', resetWeekly: '6d' },
                { id: 'qa-hs-4', label: 'FullMid', defaultLabel: 'FullMid', hasCustomLabel: false, isCurrent: false, hidden: false, disabled: false, tier: 'PRO', quota5h: 100, quotaWeekly: 70, reset5h: 'Hazır', resetWeekly: '4d' },
              ];
              let customOrderIds = [];

              const buildServerList = () => {
                const base = defaultSort(serverAccounts);
                if (!customOrderIds.length) return base;
                const byId = new Map(base.map((a) => [a.id, a]));
                const out = [];
                const seen = new Set();
                for (const id of customOrderIds) {
                  if (byId.has(id) && !seen.has(id)) { seen.add(id); out.push(byId.get(id)); }
                }
                for (const a of base) if (!seen.has(a.id)) out.push(a);
                return out;
              };

              window.__agAccountSwitcherCall = (raw) => {
                const msg = JSON.parse(raw);
                const respond = (result) => {
                  if (typeof window.__agAccountSwitcherResolve === 'function') {
                    window.__agAccountSwitcherResolve(msg.id, JSON.stringify(result));
                  }
                };
                if (msg.action === 'list-accounts' || msg.action === 'refresh-cache') {
                  queueMicrotask(() => respond({ ok: true, accounts: buildServerList(), activeId: 'qa-hs-1', hasCustomOrder: customOrderIds.length > 0 }));
                } else if (msg.action === 'set-hidden') {
                  serverAccounts = serverAccounts.map((a) => (a.id === msg.payload.accountId ? { ...a, hidden: Boolean(msg.payload.hidden) } : a));
                  queueMicrotask(() => respond({ ok: true, accounts: buildServerList(), activeId: 'qa-hs-1', hasCustomOrder: customOrderIds.length > 0 }));
                } else if (msg.action === 'reorder-accounts') {
                  customOrderIds = Array.isArray(msg.payload?.accountIds) ? msg.payload.accountIds.slice() : [];
                  queueMicrotask(() => respond({ ok: true, order: customOrderIds, accounts: buildServerList(), activeId: 'qa-hs-1', hasCustomOrder: customOrderIds.length > 0 }));
                } else {
                  queueMicrotask(() => respond({ ok: true, accounts: buildServerList(), activeId: 'qa-hs-1', hasCustomOrder: customOrderIds.length > 0 }));
                }
              };

              try {
                window.__agAccountSwitcherOnUpdate({ ok: true, accounts: buildServerList(), activeId: 'qa-hs-1', hasCustomOrder: false });
                api.openPopover();
                await waitTick();

                // 1) Default sorting: 5h=100% first sorted by 7d DESC (95 -> 70 -> 40), then 5h=65%
                const defaultVisible = getVisibleIds();
                const hiddenToggleInitiallyAbsent = !document.querySelector('#ag-as-popover [data-ag-as-action="toggle-hidden"]');
                const resetOrderInitiallyAbsent = !document.querySelector('#ag-as-popover [data-ag-as-action="reset-order"]');

                // 2) Hide qa-hs-4 via row eye-off button
                document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-hs-4"] .ag-as-hide-btn').click();
                await waitTick();
                const visibleAfterHide = getVisibleIds();
                const hiddenRowsCollapsed = getHiddenIds();
                const hiddenToggleText = document.querySelector('#ag-as-popover [data-ag-as-action="toggle-hidden"]')?.textContent?.trim() || '';

                // 3) Toggle hidden section open via header button
                document.querySelector('#ag-as-popover [data-ag-as-action="toggle-hidden"]').click();
                await waitTick();
                const hiddenRowsExpanded = getHiddenIds();

                // 4) Unhide qa-hs-4 via hidden row eye button -> returns to its quota-sorted position
                document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-hs-4"] .ag-as-hide-btn').click();
                await waitTick();
                const visibleAfterUnhide = getVisibleIds();
                const hiddenToggleGoneAfterUnhide = !document.querySelector('#ag-as-popover [data-ag-as-action="toggle-hidden"]');

                // 5) Manual reorder activates Oto reset button, clicking Oto restores default 5h->7d sort
                document.querySelector('#ag-as-popover .ag-as-row[data-account-id="qa-hs-2"] .ag-as-move-btn[data-dir="up"]').click();
                await waitTick();
                const visibleAfterManualMove = getVisibleIds();
                const resetOrderBtnPresent = Boolean(document.querySelector('#ag-as-popover [data-ag-as-action="reset-order"]'));
                document.querySelector('#ag-as-popover [data-ag-as-action="reset-order"]').click();
                await waitTick();
                const visibleAfterOtoReset = getVisibleIds();
                const resetOrderGoneAfterReset = !document.querySelector('#ag-as-popover [data-ag-as-action="reset-order"]');

                // 6) Hiding all accounts displays empty state with reveal button
                for (const id of ['qa-hs-3', 'qa-hs-4', 'qa-hs-1', 'qa-hs-2']) {
                  await api.setAccountHidden(id, true);
                }
                await waitTick();
                const allHiddenVisibleCount = getVisibleIds().length;
                const hasRevealEmptyLink = Boolean(document.querySelector('#ag-as-popover [data-ag-as-action="reveal-hidden-empty"]'));

                return {
                  isHost: true,
                  defaultVisible,
                  hiddenToggleInitiallyAbsent,
                  resetOrderInitiallyAbsent,
                  visibleAfterHide,
                  hiddenRowsCollapsed,
                  hiddenToggleText,
                  hiddenRowsExpanded,
                  visibleAfterUnhide,
                  hiddenToggleGoneAfterUnhide,
                  visibleAfterManualMove,
                  resetOrderBtnPresent,
                  visibleAfterOtoReset,
                  resetOrderGoneAfterReset,
                  allHiddenVisibleCount,
                  hasRevealEmptyLink,
                };
              } finally {
                window.__agAccountSwitcherCall = origCall;
                api.closePopover();
                const toastNode = document.getElementById('ag-as-toast');
                if (toastNode && toastNode.parentNode) toastNode.parentNode.removeChild(toastNode);
                await api.refresh().catch(() => {});
              }
            })()`,
            true,
            20000
          );

          if (!res?.isHost) continue;
          ranInteractive = true;

          assert.deepEqual(res.defaultVisible, ['qa-hs-3', 'qa-hs-4', 'qa-hs-1', 'qa-hs-2'], 'Default popover order must sort 5h=100% by 7d DESC then lower 5h');
          assert.equal(res.hiddenToggleInitiallyAbsent, true);
          assert.equal(res.resetOrderInitiallyAbsent, true);
          assert.deepEqual(res.visibleAfterHide, ['qa-hs-3', 'qa-hs-1', 'qa-hs-2'], 'Hidden account must disappear from main list');
          assert.deepEqual(res.hiddenRowsCollapsed, [], 'Hidden rows must stay collapsed until toggled');
          assert.equal(res.hiddenToggleText, '1', 'Header toggle must show hidden count 1');
          assert.deepEqual(res.hiddenRowsExpanded, ['qa-hs-4'], 'Toggling header button must reveal hidden rows');
          assert.deepEqual(res.visibleAfterUnhide, ['qa-hs-3', 'qa-hs-4', 'qa-hs-1', 'qa-hs-2'], 'Unhiding must restore account into quota-sorted position');
          assert.equal(res.hiddenToggleGoneAfterUnhide, true);
          assert.deepEqual(res.visibleAfterManualMove, ['qa-hs-3', 'qa-hs-4', 'qa-hs-2', 'qa-hs-1'], 'Manual move must still override order');
          assert.equal(res.resetOrderBtnPresent, true, 'Oto reset button must appear when custom order is active');
          assert.deepEqual(res.visibleAfterOtoReset, ['qa-hs-3', 'qa-hs-4', 'qa-hs-1', 'qa-hs-2'], 'Clicking Oto must restore default 5h->7d quota order');
          assert.equal(res.resetOrderGoneAfterReset, true);
          assert.equal(res.allHiddenVisibleCount, 0);
          assert.equal(res.hasRevealEmptyLink, true, 'All-hidden state must offer reveal hidden button');
          assert.equal(pageExceptions.length, 0, `Page exceptions: ${pageExceptions.join('; ')}`);
          break;
        } finally {
          session.close();
        }
      }

      assert.ok(ranInteractive, 'No eligible live Antigravity host found for interactive hide/sort verification');
      return 'Default 5h->7d sort, row hide/unhide, header hidden toggle, all-hidden state & Oto reset verified live via CDP';
    });

    // 16. Authoritative tier resolution (ULTRA vs PRO vs FREE, loadCodeAssist persistence, Cockpit Tools immunity, syncAccountTiers TTL)
    await runCheck('16. Authoritative tier resolution (ULTRA/PRO/FREE distinction, persistence & syncAccountTiers)', async () => {
      assert.equal(formatTier('g1-ultra-tier'), 'ULTRA');
      assert.equal(formatTier('g1-ultra-lite-tier'), 'ULTRA');
      assert.equal(formatTier('Google AI Ultra'), 'ULTRA');
      assert.equal(formatTier('Google AI Ultra (20x)'), 'ULTRA');
      assert.equal(formatTier('g1-pro-tier'), 'PRO');
      assert.equal(formatTier('Google AI Pro'), 'PRO');
      assert.equal(formatTier('free-tier'), 'FREE');
      assert.equal(formatTier('Antigravity Starter Quota'), 'FREE');
      assert.equal(formatTier('enterprise-tier'), 'TEAM');
      assert.equal(formatTier('Team Premium'), 'TEAM');
      assert.equal(formatTier('standard-tier'), 'STANDARD');
      assert.equal(formatTier('Antigravity'), null);

      assert.equal(
        extractTierFromLoadCodeAssist({
          currentTier: { id: 'free-tier', name: 'Antigravity' },
          paidTier: { id: 'g1-ultra-tier', name: 'Google AI Ultra' },
        })?.tier,
        'ULTRA'
      );
      assert.equal(
        extractTierFromLoadCodeAssist({
          currentTier: { id: 'free-tier', name: 'Antigravity' },
          paidTier: { id: 'free-tier', name: 'Antigravity Starter Quota' },
        })?.tier,
        'FREE'
      );
      assert.equal(
        extractTierFromLoadCodeAssist({
          allowedTiers: [{ id: 'standard-tier', name: 'Antigravity', isDefault: true }],
          ineligibleTiers: [{ reasonCode: 'VALIDATION_REQUIRED' }],
        }),
        null
      );

      const tierDir = path.join(tmpRoot, 'tier-distinction');
      const { storeOpts, acc1, acc2, nowSec } = createTempCockpitFixture(tierDir);
      const nowMs = nowSec * 1000;

      // Simulate Cockpit Tools queried_with_agy polluting an Ultra account with subscription_tier='g1-pro-tier'
      const polluted = readAccountRecord(acc1.id, storeOpts).account;
      polluted.quota = {
        ...(polluted.quota || {}),
        queried_with_agy: true,
        subscription_tier: 'g1-pro-tier',
        tier_id: 'g1-ultra-tier',
      };
      writeAccountRecord(acc1.id, polluted, storeOpts);
      const tierIdWins = await listAccounts({ ...storeOpts, nowMs, skipCredRead: true });
      assert.equal(
        tierIdWins.accounts.find((a) => a.id === acc1.id)?.tier,
        'ULTRA',
        'tier_id must take precedence over polluted subscription_tier'
      );

      // Now clear tier_id to match real Cockpit Tools agy behavior (subscription_tier='g1-pro-tier', tier_id=null)
      polluted.quota.tier_id = null;
      writeAccountRecord(acc1.id, polluted, storeOpts);
      const beforeSync = await listAccounts({ ...storeOpts, nowMs, skipCredRead: true });
      assert.equal(beforeSync.accounts.find((a) => a.id === acc1.id)?.tier, 'PRO');

      // Run syncAccountTiers: active account (acc1) must be checked first, resolve to ULTRA, and persist across Cockpit Tools writes
      const callOrder = [];
      let lcaCalls = 0;
      const syncRes = await syncAccountTiers({
        ...storeOpts,
        activeId: acc1.id,
        singleFlight: false,
        interAccountDelayMs: 0,
        nowFn: () => nowMs,
        fetchFn: async (url, init = {}) => {
          const u = String(url);
          if (u.startsWith('https://oauth2.googleapis.com/token')) {
            return {
              ok: true,
              status: 200,
              text: async () => JSON.stringify({ access_token: 'ya29.beta-tier-ok', expires_in: 3600 }),
            };
          }
          assert.ok(u.includes(':loadCodeAssist'), `syncAccountTiers must only call loadCodeAssist, saw ${u}`);
          lcaCalls += 1;
          const auth = String(init.headers?.Authorization || '');
          const isAlpha = auth.includes('alpha');
          callOrder.push(isAlpha ? acc1.id : acc2.id);
          if (isAlpha) {
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({
                  currentTier: { id: 'free-tier', name: 'Antigravity' },
                  paidTier: { id: 'g1-ultra-tier', name: 'Google AI Ultra' },
                }),
            };
          }
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                allowedTiers: [{ id: 'standard-tier', name: 'Antigravity', isDefault: true }],
                ineligibleTiers: [{ reasonCode: 'VALIDATION_REQUIRED' }],
              }),
          };
        },
      });
      assert.equal(syncRes.ok, true);
      assert.deepEqual(callOrder, [acc1.id, acc2.id], 'Active account must be verified first');
      assert.equal(syncRes.updatedCount, 1);
      assert.equal(syncRes.changedCount, 1);
      assert.equal(syncRes.skippedCount, 1, 'Ineligible account without tier must be skipped without error');

      const afterSync = await listAccounts({ ...storeOpts, nowMs, skipCredRead: true });
      assert.equal(afterSync.accounts.find((a) => a.id === acc1.id)?.tier, 'ULTRA', 'Verified loadCodeAssist ULTRA must override Cockpit Tools g1-pro-tier');
      assert.equal(afterSync.accounts.find((a) => a.id === acc2.id)?.tier, 'ULTRA', 'Ineligible loadCodeAssist must preserve existing fallback tier');

      // Second syncAccountTiers within TTL must make 0 network calls (both verified & unresolved cached)
      const callsBefore = lcaCalls;
      const cachedSync = await syncAccountTiers({
        ...storeOpts,
        activeId: acc1.id,
        singleFlight: false,
        interAccountDelayMs: 0,
        nowFn: () => nowMs + 10 * 60 * 1000,
        fetchFn: async () => {
          lcaCalls += 1;
          throw new Error('Unexpected network call within tier TTL');
        },
      });
      assert.equal(lcaCalls, callsBefore, 'Second tier sync within TTL must make 0 API calls');
      assert.equal(cachedSync.cachedCount, 2);

      // Verify tiersFile contains zero emails or tokens and setVerifiedTier preserves previous tier on null update
      const tiersRaw = fs.readFileSync(storeOpts.tiersFile, 'utf8');
      assert.equal(tiersRaw.includes('@'), false, 'tiersFile leaked @');
      setVerifiedTier(acc1.id, { tier: null, ineligible: true }, { ...storeOpts, nowMs: nowMs + 1000 });
      assert.equal(getVerifiedTiers(storeOpts)[acc1.id]?.tier, 'ULTRA', 'Null tier check must never clobber previously verified ULTRA');

      return 'ULTRA/PRO/FREE/TEAM normalization, tier_id precedence, loadCodeAssist override & 6h/1h TTL cache verified';
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\nSummary: ${results.length - failed.length}/${results.length} passed`);
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(redactSecrets(err?.stack || err));
  process.exit(1);
});
