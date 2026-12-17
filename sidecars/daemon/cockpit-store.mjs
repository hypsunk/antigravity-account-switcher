import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_CONFIG = Object.freeze({
  launchOnSwitch: true,
  showQuota: true,
  compactRows: false,
});

const TIER_MAP = new Map([
  ['g1-pro-tier', 'PRO'],
  ['pro-tier', 'PRO'],
  ['g1-ultra-tier', 'ULTRA'],
  ['g1-ultra-lite-tier', 'ULTRA'],
  ['ultra-tier', 'ULTRA'],
  ['ultra-lite-tier', 'ULTRA'],
  ['g1-plus-tier', 'PLUS'],
  ['plus-tier', 'PLUS'],
  ['g1-free-tier', 'FREE'],
  ['free-tier', 'FREE'],
  ['g1-team-tier', 'TEAM'],
  ['team-tier', 'TEAM'],
  ['g1-enterprise-tier', 'TEAM'],
  ['enterprise-tier', 'TEAM'],
  ['standard-tier', 'STANDARD'],
]);

const GENERIC_TIER_NAMES = new Set([
  'antigravity',
  'google ai',
  'unknown',
  'none',
  'null',
  'undefined',
  'n/a',
  '-',
]);

/**
 * Redact emails, JWTs, OAuth tokens, and long secret-like strings before logging or returning errors.
 */
export function redactSecrets(input) {
  let text = String(input ?? '');
  text = text.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]');
  text = text.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*)?/g, '[redacted-jwt]');
  text = text.replace(/\b(?:ya29\.[A-Za-z0-9._-]{10,}|1\/\/[A-Za-z0-9._-]{10,}|GOCSPX-[A-Za-z0-9_-]{8,})/g, '[redacted-token]');
  return text;
}

export function resolvePowerShellExe() {
  if (process.platform === 'win32') {
    const full = path.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe'
    );
    if (fs.existsSync(full)) return full;
  }
  return 'powershell.exe';
}

/**
 * Resolve all Cockpit Tools and Gemini storage paths with test-friendly overrides.
 */
export function resolvePaths(opts = {}) {
  const home = os.homedir();
  const cockpitDir = path.resolve(opts.cockpitDir || path.join(home, '.cockpit_tools'));
  const geminiDir = path.resolve(opts.geminiDir || path.join(home, '.gemini'));
  const configDir = path.join(geminiDir, 'config');
  return {
    cockpitDir,
    geminiDir,
    sqlitePath: opts.sqlitePath ? path.resolve(opts.sqlitePath) : path.join(cockpitDir, 'antigravity_accounts.sqlite'),
    keyPath: opts.keyPath ? path.resolve(opts.keyPath) : path.join(cockpitDir, 'secure-account-storage.key'),
    accountsDir: opts.accountsDir ? path.resolve(opts.accountsDir) : path.join(cockpitDir, 'accounts'),
    cacheDir: opts.cacheDir
      ? path.resolve(opts.cacheDir)
      : path.join(cockpitDir, 'cache', 'quota_api_v1_desktop', 'authorized'),
    currentAccountPath: opts.currentAccountPath
      ? path.resolve(opts.currentAccountPath)
      : path.join(cockpitDir, 'current_account.json'),
    labelsFile: opts.labelsFile
      ? path.resolve(opts.labelsFile)
      : path.join(configDir, 'antigravity-account-switcher-labels.json'),
    orderFile: opts.orderFile
      ? path.resolve(opts.orderFile)
      : path.join(configDir, 'antigravity-account-switcher-order.json'),
    hiddenFile: opts.hiddenFile
      ? path.resolve(opts.hiddenFile)
      : path.join(configDir, 'antigravity-account-switcher-hidden.json'),
    tiersFile: opts.tiersFile
      ? path.resolve(opts.tiersFile)
      : path.join(configDir, 'antigravity-account-switcher-tiers.json'),
    configFile: opts.configFile
      ? path.resolve(opts.configFile)
      : path.join(configDir, 'antigravity-account-switcher-config.json'),
    usageMonitorDataDir: opts.usageMonitorDataDir
      ? path.resolve(opts.usageMonitorDataDir)
      : path.join(geminiDir, 'antigravity', 'sidecar_data', 'usage-monitor', 'panel', 'data'),
  };
}

function isSymlinkSync(targetPath) {
  try {
    return fs.lstatSync(targetPath).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Write a file atomically using temp file + fsync + rename (never creates .bak files).
 */
export function atomicWriteFile(filePath, content, opts = {}) {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  const mode = typeof opts.mode === 'number' ? opts.mode : 0o600;
  if (isSymlinkSync(resolved)) {
    throw new Error(`Refusing symbolic link target: ${path.basename(resolved)}`);
  }
  fs.mkdirSync(dir, { recursive: true });
  const tmpName = `.${path.basename(resolved)}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  const tmpPath = path.join(dir, tmpName);
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, 'wx', mode);
    const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    let written = 0;
    while (written < buf.length) {
      written += fs.writeSync(fd, buf, written, buf.length - written);
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    try {
      fs.chmodSync(tmpPath, mode);
    } catch {}

    let renamed = false;
    let lastErr = null;
    const waitBuf = process.platform === 'win32' ? new Int32Array(new SharedArrayBuffer(4)) : null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        fs.renameSync(tmpPath, resolved);
        renamed = true;
        break;
      } catch (err) {
        lastErr = err;
        if (process.platform !== 'win32' || !['EBUSY', 'EPERM', 'EACCES', 'EEXIST'].includes(err?.code)) {
          throw err;
        }
        if (waitBuf && attempt < 3) {
          try {
            Atomics.wait(waitBuf, 0, 0, 15 * (attempt + 1));
          } catch {}
        }
      }
    }
    if (!renamed) {
      if (process.platform === 'win32' && ['EBUSY', 'EPERM', 'EACCES', 'EEXIST'].includes(lastErr?.code)) {
        if (isSymlinkSync(resolved)) {
          throw new Error(`Refusing symbolic link target: ${path.basename(resolved)}`);
        }
        fs.copyFileSync(tmpPath, resolved);
        try {
          fs.unlinkSync(tmpPath);
        } catch {}
      } else {
        throw lastErr;
      }
    }
    try {
      fs.chmodSync(resolved, mode);
    } catch {}
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value ?? ''), 'utf8').digest('hex');
}

function normalizeEmailForHash(email) {
  return String(email ?? '').trim().toLowerCase();
}

/**
 * Load the 32-byte AES-256-GCM key from secure-account-storage.key.
 */
export function loadStorageKey(opts = {}) {
  const { keyPath } = resolvePaths(opts);
  if (!fs.existsSync(keyPath)) return null;
  const raw = fs.readFileSync(keyPath, 'utf8').trim();
  const key = Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error(`Invalid secure-account-storage.key length: expected 32 bytes, got ${key.length}`);
  }
  return key;
}

/**
 * Decrypt a SecureAccountEnvelope (AES-256-GCM with 16-byte trailing tag) or legacy plaintext JSON.
 */
export function decryptAccountEnvelope(rawOrObj, keyBuf) {
  const obj = typeof rawOrObj === 'string' ? JSON.parse(rawOrObj) : rawOrObj;
  if (!obj || typeof obj !== 'object') {
    throw new Error('Invalid account record format');
  }
  if (obj.ciphertext && obj.nonce && obj.algorithm === 'AES-256-GCM') {
    if (!keyBuf || keyBuf.length !== 32) {
      throw new Error('Missing 32-byte decryption key for SecureAccountEnvelope');
    }
    const nonce = Buffer.from(obj.nonce, 'base64');
    const combined = Buffer.from(obj.ciphertext, 'base64');
    if (nonce.length !== 12 || combined.length < 16) {
      throw new Error('Corrupt SecureAccountEnvelope nonce or ciphertext');
    }
    const enc = combined.subarray(0, combined.length - 16);
    const tag = combined.subarray(combined.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, nonce);
    decipher.setAuthTag(tag);
    const plain = Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
    return JSON.parse(plain);
  }
  // Legacy plaintext fallback
  if (obj.token || obj.email || obj.id) {
    return obj;
  }
  throw new Error('Unsupported account record envelope');
}

/**
 * Encrypt an account JSON object into Cockpit Tools SecureAccountEnvelope format.
 */
export function encryptAccountEnvelope(accountObj, keyBuf, nowSec = Math.floor(Date.now() / 1000)) {
  if (!keyBuf || keyBuf.length !== 32) {
    throw new Error('Missing 32-byte encryption key for SecureAccountEnvelope');
  }
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, nonce);
  const plaintext = Buffer.from(JSON.stringify(accountObj), 'utf8');
  const enc = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const combined = Buffer.concat([enc, tag]);
  return {
    version: 1,
    kind: 'antigravity',
    algorithm: 'AES-256-GCM',
    key_id: 'local-secure-account-storage-v1',
    nonce: nonce.toString('base64'),
    ciphertext: combined.toString('base64'),
    encrypted_at: Math.floor(Number(nowSec) || Date.now() / 1000),
  };
}

export function isSafeAccountId(accountId) {
  const id = String(accountId ?? '').trim();
  return Boolean(id && id.length <= 128 && !/[/\\:*?"<>|\u0000-\u001f]|\.\./.test(id));
}

function assertSafeAccountId(accountId) {
  const id = String(accountId ?? '').trim();
  if (!isSafeAccountId(id)) {
    throw new Error('Invalid accountId');
  }
  return id;
}

export function readAccountRecord(accountId, opts = {}) {
  const safeId = assertSafeAccountId(accountId);
  const paths = resolvePaths(opts);
  const filePath = path.join(paths.accountsDir, `${safeId}.json`);
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw);
  const isEncrypted = Boolean(parsed?.ciphertext && parsed?.algorithm === 'AES-256-GCM');
  const keyBuf = isEncrypted ? loadStorageKey(opts) : null;
  return {
    account: decryptAccountEnvelope(parsed, keyBuf),
    wasEncrypted: isEncrypted,
    filePath,
  };
}

export function writeAccountRecord(accountId, accountObj, opts = {}) {
  const safeId = assertSafeAccountId(accountId);
  const paths = resolvePaths(opts);
  const filePath = path.join(paths.accountsDir, `${safeId}.json`);
  const keyBuf = loadStorageKey(opts);
  let serialized;
  if (keyBuf) {
    const envelope = encryptAccountEnvelope(accountObj, keyBuf, opts.nowSec);
    serialized = JSON.stringify(envelope, null, 2);
  } else if (opts.allowPlaintext) {
    serialized = JSON.stringify(accountObj, null, 2);
  } else {
    throw new Error('Cannot write encrypted account file without secure-account-storage.key');
  }
  atomicWriteFile(filePath, serialized, { mode: 0o600 });
}

function readJsonObjectSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function getConfig(opts = {}) {
  const { configFile } = resolvePaths(opts);
  const raw = readJsonObjectSafe(configFile);
  return {
    launchOnSwitch: typeof raw.launchOnSwitch === 'boolean' ? raw.launchOnSwitch : DEFAULT_CONFIG.launchOnSwitch,
    showQuota: typeof raw.showQuota === 'boolean' ? raw.showQuota : DEFAULT_CONFIG.showQuota,
    compactRows: typeof raw.compactRows === 'boolean' ? raw.compactRows : DEFAULT_CONFIG.compactRows,
  };
}

export function setConfig(patch = {}, opts = {}) {
  const { configFile } = resolvePaths(opts);
  const current = getConfig(opts);
  const src = patch && typeof patch === 'object' ? patch : {};
  const next = {
    launchOnSwitch: typeof src.launchOnSwitch === 'boolean' ? src.launchOnSwitch : current.launchOnSwitch,
    showQuota: typeof src.showQuota === 'boolean' ? src.showQuota : current.showQuota,
    compactRows: typeof src.compactRows === 'boolean' ? src.compactRows : current.compactRows,
  };
  atomicWriteFile(configFile, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  return next;
}

function sanitizeLabel(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

export function getLabels(opts = {}) {
  const { labelsFile } = resolvePaths(opts);
  const raw = readJsonObjectSafe(labelsFile);
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k === 'string' && typeof v === 'string') {
      const clean = sanitizeLabel(v);
      if (clean) out[k] = clean;
    }
  }
  return out;
}

export function setLabel(accountId, label, opts = {}) {
  const safeId = assertSafeAccountId(accountId);
  const { labelsFile } = resolvePaths(opts);
  const labels = getLabels(opts);
  const cleaned = sanitizeLabel(label);
  if (!cleaned) {
    delete labels[safeId];
  } else {
    labels[safeId] = cleaned;
  }
  atomicWriteFile(labelsFile, JSON.stringify(labels, null, 2) + '\n', { mode: 0o600 });
  return { accountId: safeId, label: cleaned || null, labels };
}

const MAX_ORDER_IDS = 256;

export function getAccountOrder(opts = {}) {
  const { orderFile } = resolvePaths(opts);
  try {
    if (!fs.existsSync(orderFile)) return [];
    const parsed = JSON.parse(fs.readFileSync(orderFile, 'utf8'));
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray(parsed.order)
        ? parsed.order
        : [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
      if (typeof item !== 'string') continue;
      const id = item.trim();
      if (!isSafeAccountId(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= MAX_ORDER_IDS) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function applyAccountOrder(items, orderIds = []) {
  if (!Array.isArray(items) || items.length <= 1) {
    return Array.isArray(items) ? [...items] : [];
  }
  if (!Array.isArray(orderIds) || orderIds.length === 0) {
    return [...items];
  }
  const byId = new Map();
  for (const item of items) {
    if (item && typeof item.id === 'string' && !byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  const ordered = [];
  const placed = new Set();
  for (const rawId of orderIds) {
    if (typeof rawId !== 'string') continue;
    const id = rawId.trim();
    if (!id || placed.has(id)) continue;
    const match = byId.get(id);
    if (!match) continue;
    ordered.push(match);
    placed.add(id);
  }
  for (const item of items) {
    if (item && typeof item.id === 'string' && placed.has(item.id)) continue;
    ordered.push(item);
  }
  return ordered;
}

export function setAccountOrder(accountIds, opts = {}) {
  if (!Array.isArray(accountIds)) {
    throw new Error('accountIds must be an array');
  }
  if (accountIds.length > MAX_ORDER_IDS) {
    throw new Error(`Too many accountIds (max ${MAX_ORDER_IDS})`);
  }
  const deduped = [];
  const seen = new Set();
  for (const raw of accountIds) {
    if (typeof raw !== 'string') {
      throw new Error('Invalid accountId in accountIds');
    }
    const safeId = assertSafeAccountId(raw);
    if (!seen.has(safeId)) {
      seen.add(safeId);
      deduped.push(safeId);
    }
  }

  const paths = resolvePaths(opts);
  let normalized;
  if (deduped.length === 0) {
    normalized = [];
  } else {
    const { rows } = readSqliteSummaries(paths.sqlitePath);
    const knownIds = rows.map((r) => String(r.account_id));
    const knownSet = new Set(knownIds);
    const placed = new Set();
    normalized = [];
    for (const id of deduped) {
      if (knownSet.has(id) && !placed.has(id)) {
        normalized.push(id);
        placed.add(id);
      }
    }
    for (const id of knownIds) {
      if (!placed.has(id)) {
        normalized.push(id);
        placed.add(id);
      }
    }
  }

  atomicWriteFile(paths.orderFile, JSON.stringify({ order: normalized }, null, 2) + '\n', { mode: 0o600 });
  return { order: normalized };
}

const MAX_HIDDEN_IDS = 256;

export function getHiddenAccounts(opts = {}) {
  const { hiddenFile } = resolvePaths(opts);
  try {
    if (!fs.existsSync(hiddenFile)) return [];
    const parsed = JSON.parse(fs.readFileSync(hiddenFile, 'utf8'));
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray(parsed.hidden)
        ? parsed.hidden
        : [];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
      if (typeof item !== 'string') continue;
      const id = item.trim();
      if (!isSafeAccountId(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
      if (out.length >= MAX_HIDDEN_IDS) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function setHiddenAccounts(accountIds, opts = {}) {
  if (!Array.isArray(accountIds)) {
    throw new Error('accountIds must be an array');
  }
  if (accountIds.length > MAX_HIDDEN_IDS) {
    throw new Error(`Too many hidden accountIds (max ${MAX_HIDDEN_IDS})`);
  }
  const deduped = [];
  const seen = new Set();
  for (const raw of accountIds) {
    if (typeof raw !== 'string') {
      throw new Error('Invalid accountId in hidden accountIds');
    }
    const safeId = assertSafeAccountId(raw);
    if (!seen.has(safeId)) {
      seen.add(safeId);
      deduped.push(safeId);
    }
  }
  const { hiddenFile } = resolvePaths(opts);
  atomicWriteFile(hiddenFile, JSON.stringify({ hidden: deduped }, null, 2) + '\n', { mode: 0o600 });
  return { hiddenIds: deduped };
}

export function setAccountHidden(accountId, hidden, opts = {}) {
  const safeId = assertSafeAccountId(accountId);
  if (typeof hidden !== 'boolean') {
    throw new Error('hidden must be a boolean');
  }
  const current = getHiddenAccounts(opts);
  const next = current.filter((id) => id !== safeId);
  if (hidden) {
    if (next.length >= MAX_HIDDEN_IDS) {
      throw new Error(`Too many hidden accounts (max ${MAX_HIDDEN_IDS})`);
    }
    next.push(safeId);
  }
  const { hiddenFile } = resolvePaths(opts);
  atomicWriteFile(hiddenFile, JSON.stringify({ hidden: next }, null, 2) + '\n', { mode: 0o600 });
  return { accountId: safeId, hidden, hiddenIds: next };
}

function sanitizeTierMeta(value, maxLen = 64) {
  if (typeof value !== 'string') return null;
  const cleaned = redactSecrets(value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  if (!cleaned || cleaned.includes('[redacted-')) return null;
  return cleaned;
}

export function getVerifiedTiers(opts = {}) {
  const { tiersFile } = resolvePaths(opts);
  const raw = readJsonObjectSafe(tiersFile);
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!isSafeAccountId(k) || !v || typeof v !== 'object' || Array.isArray(v)) continue;
    const tier =
      formatTier(v.tier) || formatTier(v.tierId) || formatTier(v.tierName) || null;
    const updatedAtMs = Number.isFinite(Number(v.updatedAtMs)) && Number(v.updatedAtMs) > 0
      ? Math.floor(Number(v.updatedAtMs))
      : 0;
    const checkedAtMs = Number.isFinite(Number(v.checkedAtMs)) && Number(v.checkedAtMs) > 0
      ? Math.floor(Number(v.checkedAtMs))
      : updatedAtMs;
    if (!tier && checkedAtMs <= 0) continue;
    out[k] = {
      tier,
      tierId: sanitizeTierMeta(v.tierId),
      tierName: sanitizeTierMeta(v.tierName),
      source: sanitizeTierMeta(v.source, 32) || 'loadCodeAssist',
      ineligible: Boolean(v.ineligible),
      updatedAtMs,
      checkedAtMs,
    };
  }
  return out;
}

export function mergeVerifiedTiers(updates, opts = {}) {
  if (!updates || typeof updates !== 'object') return getVerifiedTiers(opts);
  const entries = Array.isArray(updates) ? updates : Object.entries(updates);
  if (entries.length === 0) return getVerifiedTiers(opts);
  const { tiersFile } = resolvePaths(opts);
  const nowMs = typeof opts.nowMs === 'number' && Number.isFinite(opts.nowMs) ? Math.floor(opts.nowMs) : Date.now();
  const current = getVerifiedTiers(opts);
  const next = { ...current };
  let dirty = false;

  for (const pair of entries) {
    const [rawId, info] = Array.isArray(pair) ? pair : [pair?.accountId, pair];
    if (!isSafeAccountId(rawId) || !info || typeof info !== 'object') continue;
    const id = String(rawId).trim();
    const prev = next[id] || null;
    const resolvedTier =
      formatTier(info.tier) || formatTier(info.tierId) || formatTier(info.tierName) || null;
    const checkedAtMs =
      Number.isFinite(Number(info.checkedAtMs)) && Number(info.checkedAtMs) > 0
        ? Math.floor(Number(info.checkedAtMs))
        : nowMs;
    const source = sanitizeTierMeta(info.source, 32) || prev?.source || 'loadCodeAssist';

    let record;
    if (resolvedTier) {
      const tierId = sanitizeTierMeta(info.tierId) || null;
      const tierName = sanitizeTierMeta(info.tierName) || null;
      const updatedAtMs =
        Number.isFinite(Number(info.updatedAtMs)) && Number(info.updatedAtMs) > 0
          ? Math.floor(Number(info.updatedAtMs))
          : checkedAtMs;
      record = {
        tier: resolvedTier,
        tierId,
        tierName,
        source,
        ineligible: false,
        updatedAtMs,
        checkedAtMs,
      };
    } else {
      record = {
        tier: prev?.tier || null,
        tierId: prev?.tierId || null,
        tierName: prev?.tierName || null,
        source,
        ineligible: Boolean(info.ineligible),
        updatedAtMs: prev?.updatedAtMs || 0,
        checkedAtMs,
      };
    }

    if (
      !prev ||
      prev.tier !== record.tier ||
      prev.tierId !== record.tierId ||
      prev.tierName !== record.tierName ||
      prev.ineligible !== record.ineligible ||
      prev.updatedAtMs !== record.updatedAtMs ||
      prev.checkedAtMs !== record.checkedAtMs
    ) {
      next[id] = record;
      dirty = true;
    }
  }

  if (dirty) {
    atomicWriteFile(tiersFile, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
  }
  return next;
}

export function setVerifiedTier(accountId, tierInfo, opts = {}) {
  const safeId = assertSafeAccountId(accountId);
  return mergeVerifiedTiers([[safeId, tierInfo || {}]], opts);
}

function quotaSortRank(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : -1;
}

export function compareAccountsByQuota(a, b) {
  const disA = a?.disabled ? 1 : 0;
  const disB = b?.disabled ? 1 : 0;
  if (disA !== disB) return disA - disB;
  const q5A = quotaSortRank(a?.quota5h);
  const q5B = quotaSortRank(b?.quota5h);
  if (q5A !== q5B) return q5B - q5A;
  const qWA = quotaSortRank(a?.quotaWeekly);
  const qWB = quotaSortRank(b?.quotaWeekly);
  if (qWA !== qWB) return qWB - qWA;
  return 0;
}

export function sortAccountsByDefaultQuota(items) {
  if (!Array.isArray(items) || items.length <= 1) {
    return Array.isArray(items) ? [...items] : [];
  }
  return [...items].sort(compareAccountsByQuota);
}

export function parseTimestampMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value <= 0) return null;
    const ms = value >= 1e9 && value < 1e12 ? value * 1000 : value;
    return Math.floor(ms);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return parseTimestampMs(Number(trimmed));
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : null;
  }
  return null;
}

/**
 * Format an ISO resetTime timestamp or epoch ms into a clean compact countdown string (e.g. "4h 32m", "6d 23h").
 */
export function formatResetTime(value, nowMs = Date.now()) {
  const targetMs = parseTimestampMs(value);
  if (targetMs === null) return null;
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'Hazır';
  const totalMins = Math.floor(diffMs / 60000);
  if (totalMins < 1) return '<1m';
  const days = Math.floor(totalMins / 1440);
  const hours = Math.floor((totalMins % 1440) / 60);
  const mins = totalMins % 60;
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${mins}m`;
}

/**
 * Resolve window quotas locally when server-provided 5h / 7d reset timestamps have elapsed.
 * Makes zero network requests and respects an exhausted weekly quota cap (quotaWeekly === 0).
 */
export function resolveEffectiveWindowQuota(
  { quota5h, quotaWeekly, reset5hAtMs, resetWeeklyAtMs, reset5h, resetWeekly },
  nowMs = Date.now()
) {
  const r5Ms = parseTimestampMs(reset5hAtMs);
  const rWMs = parseTimestampMs(resetWeeklyAtMs);
  const weeklyExpired = Boolean(rWMs && rWMs <= nowMs);
  const fiveExpired = Boolean(r5Ms && r5Ms <= nowMs);

  let q5 = typeof quota5h === 'number' && Number.isFinite(quota5h) ? quota5h : null;
  let qW = typeof quotaWeekly === 'number' && Number.isFinite(quotaWeekly) ? quotaWeekly : null;
  let r5 = r5Ms ? formatResetTime(r5Ms, nowMs) : (reset5h ?? null);
  let rW = rWMs ? formatResetTime(rWMs, nowMs) : (resetWeekly ?? null);

  if (weeklyExpired) {
    if (qW !== null || q5 !== null) {
      qW = 100;
      q5 = 100;
    }
    rW = 'Hazır';
    r5 = 'Hazır';
  } else if (fiveExpired) {
    if (qW === 0) {
      q5 = 0;
      r5 = '—';
    } else {
      q5 = 100;
      r5 = 'Hazır';
    }
  }

  return {
    quota5h: q5,
    quotaWeekly: qW,
    reset5h: r5,
    resetWeekly: rW,
    reset5hAtMs: r5Ms,
    resetWeeklyAtMs: rWMs,
  };
}

function toQuotaPercentFromFraction(rawFraction) {
  if (typeof rawFraction !== 'number' || !Number.isFinite(rawFraction)) return null;
  const scaled = rawFraction <= 1 ? rawFraction * 100 : rawFraction;
  return Math.max(0, Math.min(100, Math.floor(scaled + 1e-6)));
}

function toQuotaPercentFromPct(rawPct) {
  if (typeof rawPct !== 'number' || !Number.isFinite(rawPct)) return null;
  return Math.max(0, Math.min(100, Math.floor(rawPct + 1e-6)));
}

function findBucket(buckets, windowKey) {
  if (!Array.isArray(buckets)) return null;
  return (
    buckets.find((b) => {
      if (!b) return false;
      const w = String(b.window || '').trim().toLowerCase();
      const id = String(b.bucketId || b.bucket_id || '').trim().toLowerCase();
      return w === windowKey || id.endsWith(`-${windowKey}`);
    }) || null
  );
}

function readBucketFraction(bucket, refMs) {
  if (!bucket || typeof bucket !== 'object') return null;
  const rawFrac = bucket.remainingFraction ?? bucket.remaining_fraction;
  if (typeof rawFrac === 'number' && Number.isFinite(rawFrac)) return rawFrac;
  const resetMs = parseTimestampMs(bucket.resetTime ?? bucket.reset_time);
  if (resetMs !== null && resetMs > refMs) return 0;
  return null;
}

/**
 * Read cached quota percentages & reset timers from quota_api_v1_desktop/authorized/<sha256(email)>.json.
 */
export function parseQuotaFromCache(email, opts = {}) {
  const empty = {
    quota5h: null,
    quotaWeekly: null,
    reset5h: null,
    resetWeekly: null,
    reset5hAtMs: null,
    resetWeeklyAtMs: null,
    updatedAtMs: 0,
    tier: null,
  };
  const normalized = normalizeEmailForHash(email);
  if (!normalized) return empty;
  const { cacheDir } = resolvePaths(opts);
  const cachePath = path.join(cacheDir, `${sha256Hex(normalized)}.json`);
  if (!fs.existsSync(cachePath)) return empty;

  let data;
  try {
    data = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
  } catch {
    return empty;
  }

  const cachedTier =
    formatTier(data?.tierId) ||
    formatTier(data?.subscriptionTier) ||
    formatTier(data?.tier) ||
    formatTier(data?.tierName) ||
    null;

  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
  const rawUpdated = Number(data?.updatedAt) || 0;
  const updatedAtMs = rawUpdated > 0 ? (rawUpdated < 1e12 ? rawUpdated * 1000 : rawUpdated) : 0;
  const refMs = updatedAtMs || nowMs;
  const qs = data?.payload?.quota_summary || data?.quota_summary || null;

  let bucket5h = null;
  let bucketWeekly = null;

  if (qs) {
    const groups = qs.groups;
    if (Array.isArray(groups)) {
      const geminiGroups = groups.filter((g) => /gemini/i.test(String(g?.displayName || '')));
      const candidateGroups =
        geminiGroups.length > 0
          ? geminiGroups
          : groups.filter((g) => Array.isArray(g?.buckets) && g.buckets.length > 0);
      for (const g of candidateGroups) {
        if (!bucket5h) bucket5h = findBucket(g?.buckets, '5h');
        if (!bucketWeekly) bucketWeekly = findBucket(g?.buckets, 'weekly');
      }
    } else if (groups && typeof groups === 'object') {
      bucket5h = groups['5h'] || groups.fiveHour || null;
      bucketWeekly = groups.weekly || null;
    }
  }

  if (!bucket5h || !bucketWeekly) {
    const models = data?.payload?.models;
    if (models && typeof models === 'object') {
      const WINDOW_SPLIT_MS = 12 * 3600 * 1000;
      let rank5h = -1;
      let rankWeekly = -1;
      let modelBucket5h = null;
      let modelBucketWeekly = null;
      for (const [modelId, meta] of Object.entries(models)) {
        if (!meta || meta.disabled || !meta.quotaInfo) continue;
        if (!/^gemini-/i.test(modelId) || /image|audio/i.test(modelId)) continue;
        const resetMs = parseTimestampMs(meta.quotaInfo.resetTime ?? meta.quotaInfo.reset_time);
        const frac = readBucketFraction(meta.quotaInfo, refMs);
        if (frac === null || resetMs === null) continue;
        const rank = /^gemini-4-/i.test(modelId) ? 3 : /^gemini-3/i.test(modelId) ? 2 : 1;
        const spanMs = resetMs - refMs;
        if (spanMs > WINDOW_SPLIT_MS) {
          if (rank > rankWeekly) {
            rankWeekly = rank;
            modelBucketWeekly = { remainingFraction: frac, resetTime: resetMs };
          }
        } else {
          if (rank > rank5h) {
            rank5h = rank;
            modelBucket5h = { remainingFraction: frac, resetTime: resetMs };
          }
        }
      }
      if (!bucket5h && modelBucket5h) bucket5h = modelBucket5h;
      if (!bucketWeekly && modelBucketWeekly) bucketWeekly = modelBucketWeekly;
    }
  }

  if (!bucket5h && !bucketWeekly) return { ...empty, updatedAtMs, tier: cachedTier };

  const reset5hAtMs = parseTimestampMs(bucket5h?.resetTime ?? bucket5h?.reset_time);
  const resetWeeklyAtMs = parseTimestampMs(bucketWeekly?.resetTime ?? bucketWeekly?.reset_time);

  return {
    quota5h: toQuotaPercentFromFraction(readBucketFraction(bucket5h, refMs)),
    quotaWeekly: toQuotaPercentFromFraction(readBucketFraction(bucketWeekly, refMs)),
    reset5h: formatResetTime(reset5hAtMs, nowMs),
    resetWeekly: formatResetTime(resetWeeklyAtMs, nowMs),
    reset5hAtMs,
    resetWeeklyAtMs,
    updatedAtMs,
    tier: cachedTier,
  };
}

function readUsageMonitorHistory(usageMonitorDataDir) {
  const map = new Map();
  try {
    const histPath = path.join(usageMonitorDataDir, 'account_quota_history.json');
    if (!fs.existsSync(histPath)) return map;
    const raw = JSON.parse(fs.readFileSync(histPath, 'utf8'));
    const accounts = raw?.accounts;
    if (!accounts || typeof accounts !== 'object') return map;
    for (const [emailKey, entry] of Object.entries(accounts)) {
      const norm = normalizeEmailForHash(emailKey);
      if (norm && entry && typeof entry === 'object') {
        map.set(norm, entry);
      }
    }
  } catch {}
  return map;
}

function parseQuotaFromUsageHistory(historyEntry, nowMs = Date.now()) {
  if (!historyEntry || typeof historyEntry !== 'object') return null;
  const pools = historyEntry.pools;
  if (!pools || typeof pools !== 'object') return null;
  const geminiPool =
    pools.Gemini ||
    Object.values(pools).find((p) => p && Array.isArray(p.points) && p.points.length > 0) ||
    null;
  if (!geminiPool || !Array.isArray(geminiPool.points) || geminiPool.points.length === 0) {
    return null;
  }
  const latest = geminiPool.points[geminiPool.points.length - 1];
  if (!Array.isArray(latest) || latest.length < 2) return null;
  const tsMs = Number(latest[0]) || Number(historyEntry.updatedAtMs) || 0;
  const reset5hAtMs = parseTimestampMs(geminiPool.reset5hMs);
  const resetWeeklyAtMs = parseTimestampMs(geminiPool.resetWeeklyMs);
  return {
    quota5h: toQuotaPercentFromPct(latest[1]),
    quotaWeekly: latest.length >= 3 ? toQuotaPercentFromPct(latest[2]) : null,
    reset5h: formatResetTime(reset5hAtMs, nowMs),
    resetWeekly: formatResetTime(resetWeeklyAtMs, nowMs),
    reset5hAtMs,
    resetWeeklyAtMs,
    updatedAtMs: tsMs,
  };
}

function readCliStatusSnapshot(usageMonitorDataDir) {
  try {
    const snapPath = path.join(usageMonitorDataDir, 'cli-status-snapshot.json');
    if (!fs.existsSync(snapPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(snapPath, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function matchKnownTier(low) {
  if (!low || GENERIC_TIER_NAMES.has(low)) return null;
  if (TIER_MAP.has(low)) return TIER_MAP.get(low);
  if (/\bultra\b|g\d+-ultra|ultra[-_]?(?:tier|lite)/i.test(low)) return 'ULTRA';
  if (/\b(?:team|enterprise|workspace)\b|-(?:team|enterprise|workspace)(?:-|$)/i.test(low)) return 'TEAM';
  if (/\bpro\b|g\d+-pro|pro[-_]?tier/i.test(low)) return 'PRO';
  if (/\bplus\b|g\d+-plus|plus[-_]?tier/i.test(low)) return 'PLUS';
  if (/\b(?:free|starter)\b|g\d+-free|free[-_]?tier/i.test(low)) return 'FREE';
  if (/\bstandard\b|standard[-_]?tier/i.test(low)) return 'STANDARD';
  return null;
}

export function formatTier(rawTier) {
  if (!rawTier || typeof rawTier !== 'string') return null;
  const low = rawTier.trim().toLowerCase();
  if (!low || GENERIC_TIER_NAMES.has(low)) return null;
  const known = matchKnownTier(low);
  if (known) return known;
  const cleaned = low.replace(/^g\d+-/, '').replace(/-tier$/, '').trim().toUpperCase().slice(0, 10);
  return cleaned && !GENERIC_TIER_NAMES.has(cleaned.toLowerCase()) ? cleaned : null;
}

export function extractTierFromLoadCodeAssist(setup) {
  if (!setup || typeof setup !== 'object') return null;
  const candidates = [setup.paidTier, setup.userTier, setup.currentTier];
  for (const obj of candidates) {
    if (!obj || typeof obj !== 'object') continue;
    const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
    const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
    const tier =
      matchKnownTier(rawId.toLowerCase()) ||
      matchKnownTier(rawName.toLowerCase()) ||
      formatTier(rawId) ||
      formatTier(rawName);
    if (tier) {
      return {
        tier,
        tierId: rawId || null,
        tierName: rawName || null,
      };
    }
  }
  return null;
}

function extractEmailFromJwt(jwt) {
  if (typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length < 2) return null;
  try {
    const payloadJson = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(payloadJson);
    return typeof parsed?.email === 'string' ? parsed.email : null;
  } catch {
    return null;
  }
}

const CRED_CACHE_TTL_MS = 5000;
const _credCache = new Map();
const _credInFlight = new Map();
let _credCacheGen = 0;

export function invalidateCredentialCache(targetName = null) {
  _credCacheGen += 1;
  if (targetName) {
    const key = String(targetName);
    _credCache.delete(key);
    _credInFlight.delete(key);
  } else {
    _credCache.clear();
    _credInFlight.clear();
  }
}

/**
 * Read Windows Credential Manager entry (default "gemini:antigravity") safely via PowerShell -EncodedCommand.
 * Never returns secrets outside memory comparison.
 */
export function readWindowsCredential(opts = {}) {
  if (typeof opts.readCredFn === 'function') {
    return Promise.resolve().then(() => opts.readCredFn());
  }
  if (opts.skipCredRead || process.platform !== 'win32') {
    return Promise.resolve(null);
  }
  const targetName = String(opts.targetName || 'gemini:antigravity');
  const nowMs = Date.now();
  if (!opts.noCache) {
    const cached = _credCache.get(targetName);
    if (cached && cached.expiresAt > nowMs) {
      return Promise.resolve(cached.value);
    }
    const existingFlight = _credInFlight.get(targetName);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const genAtStart = _credCacheGen;
  const escapedTarget = targetName.replace(/'/g, "''");
  const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class AgCredReader {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    public static extern bool CredReadW(string target, uint type, uint flags, out IntPtr credential);

    [DllImport("advapi32.dll")]
    public static extern void CredFree(IntPtr cred);

    public static string ReadTarget(string target) {
        IntPtr ptr;
        if (!CredReadW(target, 1, 0, out ptr)) return "";
        try {
            var cred = Marshal.PtrToStructure<CREDENTIAL>(ptr);
            if (cred.CredentialBlob == IntPtr.Zero || cred.CredentialBlobSize == 0) return "";
            byte[] bytes = new byte[cred.CredentialBlobSize];
            Marshal.Copy(cred.CredentialBlob, bytes, 0, (int)cred.CredentialBlobSize);
            return Encoding.UTF8.GetString(bytes);
        } finally {
            CredFree(ptr);
        }
    }
}
"@
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
[AgCredReader]::ReadTarget('${escapedTarget}')
`;
  const encodedCmd = Buffer.from(psScript, 'utf16le').toString('base64');
  const promise = new Promise((resolve) => {
    execFile(
      resolvePowerShellExe(),
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCmd],
      { windowsHide: true, timeout: 10000, maxBuffer: 65536 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve(null);
          return;
        }
        const trimmed = String(stdout).replace(/^\uFEFF/, '').trim();
        if (!trimmed) {
          if (!opts.noCache && _credCacheGen === genAtStart) {
            _credCache.set(targetName, { value: null, expiresAt: Date.now() + CRED_CACHE_TTL_MS });
          }
          resolve(null);
          return;
        }
        try {
          const parsed = JSON.parse(trimmed);
          if (!opts.noCache && _credCacheGen === genAtStart) {
            _credCache.set(targetName, { value: parsed, expiresAt: Date.now() + CRED_CACHE_TTL_MS });
          }
          resolve(parsed);
        } catch {
          resolve(null);
        }
      }
    );
  });
  if (!opts.noCache) {
    _credInFlight.set(targetName, promise);
    promise.finally(() => {
      if (_credInFlight.get(targetName) === promise) {
        _credInFlight.delete(targetName);
      }
    });
  }
  return promise;
}

export function readSqliteSummaries(sqlitePath) {
  if (!fs.existsSync(sqlitePath)) {
    return { rows: [], indexCurrentId: null };
  }
  const db = new DatabaseSync(sqlitePath, { readOnly: true });
  try {
    try {
      db.exec('PRAGMA busy_timeout = 5000');
    } catch {}
    const rawRows = db
      .prepare(
        `SELECT source, position, account_id, email, created_at, last_used, plan_type
         FROM summaries
         ORDER BY source ASC, position ASC`
      )
      .all();
    let indexCurrentId = null;
    let indexSource = null;
    try {
      const stRow = db
        .prepare('SELECT state FROM account_index_state WHERE singleton = 1')
        .get();
      if (stRow?.state) {
        const parsedState = JSON.parse(stRow.state);
        if (typeof parsedState?.current_id === 'string' && parsedState.current_id) {
          indexCurrentId = parsedState.current_id;
        }
        if (typeof parsedState?.source === 'number' && Number.isInteger(parsedState.source)) {
          indexSource = parsedState.source;
        }
      }
    } catch {}
    const filteredRows =
      indexSource !== null && rawRows.some((r) => r.source === indexSource)
        ? rawRows.filter((r) => r.source === indexSource)
        : rawRows;
    const seen = new Set();
    const rows = [];
    for (const r of filteredRows) {
      const id = String(r?.account_id ?? '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      rows.push(r);
    }
    return { rows, indexCurrentId };
  } finally {
    db.close();
  }
}

/**
 * List sanitized account objects for UI rendering.
 * Never returns email addresses, tokens, or decryption keys.
 */
export async function listAccounts(opts = {}) {
  const paths = resolvePaths(opts);
  const labels = getLabels(opts);
  const savedOrder = getAccountOrder(opts);
  const hiddenSet = new Set(getHiddenAccounts(opts));
  const verifiedTiers = getVerifiedTiers(opts);
  const config = getConfig(opts);
  const { rows, indexCurrentId } = readSqliteSummaries(paths.sqlitePath);

  let keyBuf = null;
  try {
    keyBuf = loadStorageKey(opts);
  } catch {
    keyBuf = null;
  }

  let credRefreshHash = null;
  let credEmailHash = null;
  try {
    const cred = await readWindowsCredential(opts);
    if (cred && typeof cred === 'object') {
      const rt = cred?.token?.refresh_token;
      if (typeof rt === 'string' && rt.length > 0) {
        credRefreshHash = sha256Hex(rt);
      }
      const rawCredEmail =
        cred.id_token_email ||
        extractEmailFromJwt(cred.id_token) ||
        extractEmailFromJwt(cred?.token?.id_token) ||
        '';
      const normCredEmail = normalizeEmailForHash(rawCredEmail);
      if (normCredEmail) {
        credEmailHash = sha256Hex(normCredEmail);
      }
    }
  } catch {}

  const nowMs = typeof opts.nowMs === 'number' ? opts.nowMs : Date.now();
  const usageHistoryMap = readUsageMonitorHistory(paths.usageMonitorDataDir);
  const cliSnapshot = readCliStatusSnapshot(paths.usageMonitorDataDir);

  let matchedByRefreshId = null;
  let matchedByEmailId = null;
  let matchedByCurrentFileId = null;
  const currentAccountFile = readJsonObjectSafe(paths.currentAccountPath);
  const currentFileEmailHash = currentAccountFile?.email
    ? sha256Hex(normalizeEmailForHash(currentAccountFile.email))
    : null;
  const lastSwitchedById = new Map();
  const cacheUpdatedById = new Map();
  const intermediate = rows.map((row, idx) => {
    const id = String(row.account_id);
    const normEmail = normalizeEmailForHash(row.email);
    const emailPrefix = String(row.email || '').trim().split('@')[0].trim();
    const defaultLabel = emailPrefix || `Hesap ${idx + 1}`;
    const customLabel = labels[id] || '';
    const emailHash = sha256Hex(normEmail);
    const cacheQuota = parseQuotaFromCache(row.email, opts);
    if (cacheQuota.updatedAtMs > 0) {
      cacheUpdatedById.set(id, cacheQuota.updatedAtMs);
    }
    const histQuota = parseQuotaFromUsageHistory(usageHistoryMap.get(normEmail), nowMs);

    const cacheHasAnyQuota = cacheQuota.quota5h !== null || cacheQuota.quotaWeekly !== null;
    const histHasAnyQuota = Boolean(
      histQuota && (histQuota.quota5h !== null || histQuota.quotaWeekly !== null)
    );
    const useHist =
      histHasAnyQuota && (!cacheHasAnyQuota || histQuota.updatedAtMs >= cacheQuota.updatedAtMs);

    const rawQuota5h = useHist ? histQuota.quota5h : cacheQuota.quota5h;
    const rawQuotaWeekly = useHist
      ? histQuota.quotaWeekly ?? cacheQuota.quotaWeekly
      : cacheQuota.quotaWeekly;
    const rawReset5h = useHist ? histQuota.reset5h : cacheQuota.reset5h;
    const rawResetWeekly = useHist
      ? histQuota.resetWeekly ?? (histQuota.quotaWeekly === null ? cacheQuota.resetWeekly : null)
      : cacheQuota.resetWeekly;
    const rawReset5hAtMs = useHist ? histQuota.reset5hAtMs : cacheQuota.reset5hAtMs;
    const rawResetWeeklyAtMs = useHist
      ? histQuota.resetWeeklyAtMs ?? (histQuota.quotaWeekly === null ? cacheQuota.resetWeeklyAtMs : null)
      : cacheQuota.resetWeeklyAtMs;
    const resolvedQuota = resolveEffectiveWindowQuota(
      {
        quota5h: rawQuota5h,
        quotaWeekly: rawQuotaWeekly,
        reset5hAtMs: rawReset5hAtMs,
        resetWeeklyAtMs: rawResetWeeklyAtMs,
        reset5h: rawReset5h,
        resetWeekly: rawResetWeekly,
      },
      nowMs
    );

    let disabled = false;
    let tier = formatTier(row.plan_type);
    let lastUsed = Number.isFinite(Number(row.last_used)) ? Number(row.last_used) : null;

    if (isSafeAccountId(id)) {
      const accPath = path.join(paths.accountsDir, `${id}.json`);
      if (fs.existsSync(accPath)) {
        try {
          const rawEnv = JSON.parse(fs.readFileSync(accPath, 'utf8'));
          const dec = decryptAccountEnvelope(rawEnv, keyBuf);
          if (typeof dec.disabled === 'boolean') disabled = dec.disabled;
          const decTier =
            formatTier(dec?.quota?.tier_id) || formatTier(dec?.quota?.subscription_tier);
          if (decTier) tier = decTier;
          if (Number.isFinite(Number(dec.last_used)) && Number(dec.last_used) > 0) {
            lastUsed = Number(dec.last_used);
          }
          if (Number.isFinite(Number(dec.last_switched_at)) && Number(dec.last_switched_at) > 0) {
            lastSwitchedById.set(id, Number(dec.last_switched_at));
          }
          const accRt = dec?.token?.refresh_token;
          if (!matchedByRefreshId && credRefreshHash && typeof accRt === 'string' && accRt.length > 0) {
            if (sha256Hex(accRt) === credRefreshHash) {
              matchedByRefreshId = id;
            }
          }
        } catch {
          // Ignore decrypt error for individual item so UI stays resilient
        }
      }
    }

    if (cacheQuota.tier) {
      tier = cacheQuota.tier;
    }
    const verifiedTier = verifiedTiers[id];
    if (verifiedTier?.tier) {
      tier = verifiedTier.tier;
    }

    if (!matchedByEmailId && credEmailHash && emailHash === credEmailHash) {
      matchedByEmailId = id;
    }
    if (!matchedByCurrentFileId && currentFileEmailHash && emailHash === currentFileEmailHash) {
      matchedByCurrentFileId = id;
    }

    return {
      id,
      label: customLabel || defaultLabel,
      defaultLabel,
      hasCustomLabel: Boolean(customLabel),
      isCurrent: false,
      hidden: hiddenSet.has(id),
      disabled,
      tier,
      quota5h: resolvedQuota.quota5h,
      quotaWeekly: resolvedQuota.quotaWeekly,
      reset5h: resolvedQuota.reset5h,
      resetWeekly: resolvedQuota.resetWeekly,
      reset5hAtMs: resolvedQuota.reset5hAtMs,
      resetWeeklyAtMs: resolvedQuota.resetWeeklyAtMs,
      lastUsed,
    };
  });

  const validIds = new Set(intermediate.map((a) => a.id));
  const validIndexId = indexCurrentId && validIds.has(indexCurrentId) ? indexCurrentId : null;
  const activeId =
    matchedByRefreshId ||
    matchedByEmailId ||
    validIndexId ||
    matchedByCurrentFileId ||
    (intermediate[0]?.id ?? null);
  const activeLastSwitchedAt = activeId ? lastSwitchedById.get(activeId) || 0 : 0;
  const activeCacheUpdatedAtMs = activeId ? cacheUpdatedById.get(activeId) || 0 : 0;
  const snapUpdatedMs = Number(cliSnapshot?.updatedAtMs) || 0;
  const snapDataMs = Number(cliSnapshot?.quotas?.meta?.fetchedAtMs) || snapUpdatedMs;
  const snapActivePool = cliSnapshot?.quotas?.activePool || null;
  const snapOfficialOk =
    cliSnapshot?.quotas?.meta?.hasOfficialData !== false &&
    cliSnapshot?.quotas?.meta?.isStale !== true;
  const snapIsFresh =
    Boolean(snapActivePool) &&
    snapOfficialOk &&
    snapDataMs > 0 &&
    nowMs - snapDataMs <= 30 * 60 * 1000 &&
    snapDataMs >= activeLastSwitchedAt * 1000 &&
    !(activeCacheUpdatedAtMs > snapDataMs + 5 * 60 * 1000);

  const accounts = intermediate.map((item) => {
    const isCurrent = Boolean(activeId && item.id === activeId);
    if (!isCurrent || !snapIsFresh) {
      return { ...item, isCurrent };
    }
    const live5h =
      typeof snapActivePool.remainingPct === 'number' && Number.isFinite(snapActivePool.remainingPct)
        ? Math.max(0, Math.min(100, Math.round(snapActivePool.remainingPct)))
        : typeof snapActivePool.remainingIntPct === 'number'
          ? Math.max(0, Math.min(100, Math.floor(snapActivePool.remainingIntPct)))
          : toQuotaPercentFromPct(snapActivePool.remainingPct);
    const liveWeeklyRaw =
      typeof snapActivePool.weeklyRemainingPct === 'number' && Number.isFinite(snapActivePool.weeklyRemainingPct)
        ? snapActivePool.weeklyRemainingPct
        : typeof cliSnapshot?.quotas?.weekly?.remainingPct === 'number' &&
            Number.isFinite(cliSnapshot.quotas.weekly.remainingPct)
          ? cliSnapshot.quotas.weekly.remainingPct
          : null;
    const liveWeekly =
      liveWeeklyRaw !== null
        ? Math.max(0, Math.min(100, Math.round(liveWeeklyRaw)))
        : typeof snapActivePool.weeklyRemainingIntPct === 'number'
          ? Math.max(0, Math.min(100, Math.floor(snapActivePool.weeklyRemainingIntPct)))
          : typeof cliSnapshot?.quotas?.weekly?.remainingIntPct === 'number'
            ? Math.max(0, Math.min(100, Math.floor(cliSnapshot.quotas.weekly.remainingIntPct)))
            : toQuotaPercentFromPct(snapActivePool.weeklyRemainingPct);
    const liveReset5hAtMs = parseTimestampMs(snapActivePool.resetTime) ?? item.reset5hAtMs;
    const liveResetWeeklyAtMs =
      parseTimestampMs(snapActivePool.weeklyResetTime || cliSnapshot?.quotas?.weekly?.resetTime) ??
      item.resetWeeklyAtMs;
    const liveResolved = resolveEffectiveWindowQuota(
      {
        quota5h: live5h ?? item.quota5h,
        quotaWeekly: liveWeekly ?? item.quotaWeekly,
        reset5hAtMs: liveReset5hAtMs,
        resetWeeklyAtMs: liveResetWeeklyAtMs,
        reset5h: formatResetTime(liveReset5hAtMs, nowMs) ?? item.reset5h,
        resetWeekly: formatResetTime(liveResetWeeklyAtMs, nowMs) ?? item.resetWeekly,
      },
      nowMs
    );
    return {
      ...item,
      isCurrent,
      quota5h: liveResolved.quota5h,
      quotaWeekly: liveResolved.quotaWeekly,
      reset5h: liveResolved.reset5h,
      resetWeekly: liveResolved.resetWeekly,
      reset5hAtMs: liveResolved.reset5hAtMs,
      resetWeeklyAtMs: liveResolved.resetWeeklyAtMs,
    };
  });

  const defaultSorted = sortAccountsByDefaultQuota(accounts);
  const hasCustomOrder = savedOrder.some((id) => validIds.has(id));
  const orderedAccounts = hasCustomOrder ? applyAccountOrder(defaultSorted, savedOrder) : defaultSorted;

  return {
    accounts: orderedAccounts,
    activeId,
    hasCustomOrder,
    hiddenIds: orderedAccounts.filter((a) => a.hidden).map((a) => a.id),
    config,
  };
}
