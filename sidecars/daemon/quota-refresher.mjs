import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  atomicWriteFile,
  extractTierFromLoadCodeAssist,
  getVerifiedTiers,
  invalidateCredentialCache,
  isSafeAccountId,
  listAccounts,
  readAccountRecord,
  readSqliteSummaries,
  redactSecrets,
  resolvePaths,
  setVerifiedTier,
  sha256Hex,
  writeAccountRecord,
} from './cockpit-store.mjs';
import { acquireFileLock, refreshOAuthToken } from './native-switcher.mjs';

const CLOUD_CODE_DAILY_BASE_URL = 'https://daily-cloudcode-pa.googleapis.com';
const CLOUD_CODE_PROD_BASE_URL = 'https://cloudcode-pa.googleapis.com';
const ALLOWED_CLOUD_CODE_HOSTS = Object.freeze(
  new Set(['daily-cloudcode-pa.googleapis.com', 'cloudcode-pa.googleapis.com'])
);

const DEFAULT_IDE_VERSION = '2.37.0';
const MIN_IDE_VERSION = [2, 25, 0];
const DEFAULT_CLOUD_CODE_CL = '1003475615';
const DEFAULT_GOOGLE_API_CLIENT_VER = '10.3.0';
const DEFAULT_NODE_API_CLIENT = 'gl-node/22.21.1';
const PLUGIN_VERSION = '1.0.0';

const TOKEN_REFRESH_SKEW_SEC = 300;
const DEFAULT_CONCURRENCY = 1;
const DEFAULT_FETCH_TIMEOUT_MS = 15000;
const DEFAULT_CACHE_TTL_MS = 60000;
const DEFAULT_INTER_ACCOUNT_DELAY_MS = 150;
const DEFAULT_TIER_TTL_MS = 6 * 60 * 60 * 1000;
const DEFAULT_UNRESOLVED_TIER_TTL_MS = 60 * 60 * 1000;

let liveRefreshInFlight = null;
let tierSyncInFlight = null;
let cachedClientProfile = null;

function defaultSleep(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') t.unref();
  });
}

function parseSemverTuple(version) {
  const parts = String(version || '')
    .trim()
    .replace(/^v/i, '')
    .split(/[^0-9]+/)
    .filter(Boolean);
  if (!parts.length) return null;
  const major = Number(parts[0]);
  const minor = Number(parts[1] || 0);
  const patch = Number(parts[2] || 0);
  if (!Number.isFinite(major) || !Number.isFinite(minor) || !Number.isFinite(patch)) return null;
  return [major, minor, patch];
}

function isSemverGte(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

function readJsonVersionField(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const obj = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    const raw = obj?.ideVersion || obj?.version;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : null;
  } catch {
    return null;
  }
}

function resolveClientProfile() {
  if (cachedClientProfile) return cachedClientProfile;

  const uaOs =
    process.platform === 'darwin'
      ? 'darwin'
      : process.platform === 'linux'
        ? 'linux'
        : 'windows';
  const uaArch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  const platformName =
    uaOs === 'darwin'
      ? uaArch === 'arm64'
        ? 'DARWIN_ARM64'
        : 'DARWIN_AMD64'
      : uaOs === 'linux'
        ? uaArch === 'arm64'
          ? 'LINUX_ARM64'
          : 'LINUX_AMD64'
        : 'WINDOWS_AMD64';

  let ideVersion = DEFAULT_IDE_VERSION;
  let googleClientVer = DEFAULT_GOOGLE_API_CLIENT_VER;
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    const roots = [
      path.join(localAppData, 'Programs', 'Antigravity'),
      path.join(localAppData, 'Programs', 'antigravity'),
    ];
    for (const root of roots) {
      const detectedIde =
        readJsonVersionField(path.join(root, 'resources', 'app', 'product.json')) ||
        readJsonVersionField(path.join(root, 'resources', 'app', 'package.json'));
      const tup = detectedIde ? parseSemverTuple(detectedIde) : null;
      if (tup && isSemverGte(tup, MIN_IDE_VERSION)) {
        ideVersion = detectedIde;
      }
      const detectedClient = readJsonVersionField(
        path.join(root, 'resources', 'app', 'node_modules', 'google-auth-library', 'package.json')
      );
      if (detectedClient) {
        googleClientVer = detectedClient;
      }
    }
  }

  cachedClientProfile = Object.freeze({
    ideVersion,
    platformName,
    loadCodeAssistUserAgent: `antigravity/${ideVersion} ${uaOs}/${uaArch} google-api-nodejs-client/${googleClientVer}`,
    cloudCodeUserAgent: `antigravity/${ideVersion} (aidev_client; os_type=${uaOs}; arch=${uaArch}; cl=${DEFAULT_CLOUD_CODE_CL})`,
    xGoogApiClient: DEFAULT_NODE_API_CLIENT,
  });
  return cachedClientProfile;
}

export function validCloudCodeProjectId(projectId) {
  const trimmed = typeof projectId === 'string' ? projectId.trim() : '';
  if (!trimmed || trimmed === 'aicode-consumers') return null;
  return trimmed;
}

function resolveCloudCodeBaseUrl({ isGcpTos, preferredProjectId }) {
  if (isGcpTos && validCloudCodeProjectId(preferredProjectId)) {
    return CLOUD_CODE_PROD_BASE_URL;
  }
  return CLOUD_CODE_DAILY_BASE_URL;
}

function buildLoadCodeAssistPayload(profile, projectId) {
  const validProj = validCloudCodeProjectId(projectId);
  const metadata = {
    ideName: 'antigravity',
    ideType: 'ANTIGRAVITY',
    ideVersion: profile.ideVersion,
    pluginVersion: PLUGIN_VERSION,
    platform: profile.platformName,
    updateChannel: 'stable',
    pluginType: 'GEMINI',
    ...(validProj ? { duetProject: validProj } : {}),
  };
  return {
    metadata,
    mode: 'FULL_ELIGIBILITY_CHECK',
    ...(validProj ? { cloudaicompanionProject: validProj } : {}),
  };
}

function parseExplicitDenial(status, rawText) {
  let message = String(rawText || '').trim();
  let reason = null;
  let validationUrl = null;
  try {
    const parsed = JSON.parse(message);
    const errObj = parsed?.error;
    if (typeof errObj?.message === 'string') message = errObj.message;
    if (Array.isArray(errObj?.details)) {
      for (const d of errObj.details) {
        if (!reason && typeof d?.reason === 'string') reason = d.reason;
        if (!validationUrl && typeof d?.metadata?.validation_url === 'string') {
          validationUrl = d.metadata.validation_url;
        }
      }
    }
  } catch {}
  if (!reason) {
    if (message.includes('Verify your account')) reason = 'VALIDATION_REQUIRED';
    else if (message.includes('Subscription required')) reason = 'SUBSCRIPTION_REQUIRED';
  }
  const explicitDenial =
    status === 403 &&
    (reason === 'VALIDATION_REQUIRED' ||
      reason === 'SUBSCRIPTION_REQUIRED' ||
      Boolean(validationUrl && validationUrl.trim()));
  return { explicitDenial, reason };
}

async function postCloudCodeSingle(baseUrl, apiPath, body, headers, opts = {}) {
  const fetchFn = opts.fetchFn || globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('fetch is unavailable for live quota refresh');
  }
  const urlObj = new URL(`${baseUrl}/${apiPath}`);
  if (urlObj.protocol !== 'https:' || !ALLOWED_CLOUD_CODE_HOSTS.has(urlObj.hostname)) {
    throw new Error('Blocked non-allowlisted Cloud Code host');
  }
  const timeoutMs = Number.isFinite(opts.fetchTimeoutMs) ? opts.fetchTimeoutMs : DEFAULT_FETCH_TIMEOUT_MS;
  const fetchOpts = {
    method: 'POST',
    redirect: 'error',
    headers,
    body: JSON.stringify(body || {}),
  };
  if (typeof AbortSignal?.timeout === 'function' && timeoutMs > 0) {
    fetchOpts.signal = AbortSignal.timeout(timeoutMs);
  }
  const res = await fetchFn(urlObj.toString(), fetchOpts);
  const text = typeof res?.text === 'function' ? await res.text() : JSON.stringify(await res.json());
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {}
  return {
    ok: Boolean(res?.ok),
    status: Number(res?.status) || 0,
    text,
    data: parsed?.response ?? parsed,
  };
}

function isCacheFresh(cachePath, nowMs, cacheTtlMs) {
  if (!Number.isFinite(cacheTtlMs) || cacheTtlMs <= 0) return false;
  try {
    if (!fs.existsSync(cachePath)) return false;
    const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const updated = Number(raw?.updatedAt) || 0;
    const updatedMs = updated > 0 ? (updated < 1e12 ? updated * 1000 : updated) : 0;
    return updatedMs > 0 && nowMs - updatedMs >= 0 && nowMs - updatedMs < cacheTtlMs;
  } catch {
    return false;
  }
}

async function ensureFreshAccessToken(safeId, initialAccount, opts = {}, forceRefresh = false) {
  const paths = resolvePaths(opts);
  const nowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const initTok = initialAccount?.token;

  if (!initTok || typeof initTok !== 'object') {
    throw new Error('Account record missing OAuth token');
  }

  const initExpiry = Number(initTok.expiry_timestamp) || 0;
  if (!forceRefresh && initTok.access_token && initExpiry > nowSec + TOKEN_REFRESH_SKEW_SEC) {
    return { account: initialAccount, accessToken: initTok.access_token, tokenRefreshed: false };
  }

  const accountLockPath = path.join(paths.accountsDir, `${safeId}.json.lock`);
  const releaseLock = await acquireFileLock(accountLockPath, opts);
  try {
    const { account } = readAccountRecord(safeId, opts);
    if (!account || typeof account !== 'object' || !account.token) {
      throw new Error('Account record missing OAuth token');
    }
    const token = { ...account.token };
    const latestExpiry = Number(token.expiry_timestamp) || 0;
    if (!forceRefresh && token.access_token && latestExpiry > nowSec + TOKEN_REFRESH_SKEW_SEC) {
      return { account, accessToken: token.access_token, tokenRefreshed: false };
    }
    if (!token.refresh_token) {
      throw new Error('Account has no refresh_token');
    }
    const refreshed = await refreshOAuthToken(token.refresh_token, opts);
    const expiresIn = Number(refreshed.expires_in) || 3600;
    token.access_token = refreshed.access_token;
    token.expires_in = expiresIn;
    token.expiry_timestamp = nowSec + expiresIn;
    token.token_type = refreshed.token_type || token.token_type || 'Bearer';
    if (refreshed.refresh_token) token.refresh_token = refreshed.refresh_token;
    if (refreshed.id_token) token.id_token = refreshed.id_token;
    account.token = token;
    writeAccountRecord(safeId, account, { ...opts, nowSec });
    return { account, accessToken: token.access_token, tokenRefreshed: true };
  } finally {
    try {
      releaseLock();
    } catch {}
  }
}

async function fetchLoadCodeAssistWithRetry(safeId, initialAccount, profile, opts = {}) {
  let account = initialAccount;
  let didForceRefresh = false;

  const callOnce = async (forceRefresh) => {
    const auth = await ensureFreshAccessToken(safeId, account, opts, forceRefresh);
    account = auth.account;
    if (auth.tokenRefreshed) didForceRefresh = true;

    const preferredProjectId = validCloudCodeProjectId(
      account.token?.project_id || account.quota?.project_id
    );
    const initialIsGcpTos = Boolean(account.token?.is_gcp_tos ?? account.quota?.is_gcp_tos);
    const lcaBaseUrl = resolveCloudCodeBaseUrl({
      isGcpTos: initialIsGcpTos,
      preferredProjectId,
    });

    const lcaRes = await postCloudCodeSingle(
      lcaBaseUrl,
      'v1internal:loadCodeAssist',
      buildLoadCodeAssistPayload(profile, preferredProjectId),
      {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': profile.loadCodeAssistUserAgent,
        'x-goog-api-client': profile.xGoogApiClient,
        Accept: '*/*',
        'Accept-Encoding': 'gzip, deflate, br',
      },
      opts
    );

    if (lcaRes.status === 401) {
      const err = new Error('UNAUTHORIZED');
      err.code = 'UNAUTHORIZED';
      throw err;
    }
    if (lcaRes.status === 429) {
      return { rateLimited: true, account, accessToken: auth.accessToken };
    }

    const setup = lcaRes.ok && lcaRes.data && typeof lcaRes.data === 'object' ? lcaRes.data : null;
    const rawRespProject =
      typeof setup?.cloudaicompanionProject === 'string'
        ? setup.cloudaicompanionProject
        : setup?.cloudaicompanionProject?.id;
    const effectiveProjectId = validCloudCodeProjectId(rawRespProject) || preferredProjectId;
    const tierInfo = extractTierFromLoadCodeAssist(setup);
    const resolvedIsGcpTos =
      typeof setup?.gcpManaged === 'boolean' ? setup.gcpManaged : initialIsGcpTos;

    return {
      rateLimited: false,
      account,
      accessToken: auth.accessToken,
      lcaRes,
      setup,
      effectiveProjectId,
      resolvedIsGcpTos,
      tierInfo,
    };
  };

  try {
    return await callOnce(false);
  } catch (err) {
    if (err?.code === 'UNAUTHORIZED' && !didForceRefresh) {
      return callOnce(true);
    }
    throw err;
  }
}

function persistLoadCodeAssistTier(safeId, setup, tierInfo, opts = {}) {
  if (!setup || typeof setup !== 'object') return false;
  const nowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  const hasIneligible = Array.isArray(setup.ineligibleTiers) && setup.ineligibleTiers.length > 0;
  try {
    setVerifiedTier(
      safeId,
      tierInfo
        ? {
            tier: tierInfo.tier,
            tierId: tierInfo.tierId,
            tierName: tierInfo.tierName,
            source: 'loadCodeAssist',
            ineligible: false,
            updatedAtMs: nowMs,
            checkedAtMs: nowMs,
          }
        : {
            tier: null,
            source: 'loadCodeAssist',
            ineligible: hasIneligible,
            checkedAtMs: nowMs,
          },
      { ...opts, nowMs }
    );
    return Boolean(tierInfo?.tier);
  } catch {
    return false;
  }
}

export async function refreshAccountQuota(accountId, opts = {}) {
  const safeId = String(accountId ?? '').trim();
  if (!isSafeAccountId(safeId)) {
    return { id: safeId, status: 'failed', error: 'Invalid accountId' };
  }

  const paths = resolvePaths(opts);
  const accPath = path.join(paths.accountsDir, `${safeId}.json`);
  if (!fs.existsSync(accPath)) {
    return { id: safeId, status: 'skipped', reason: 'missing_record' };
  }

  let account;
  try {
    ({ account } = readAccountRecord(safeId, opts));
  } catch (err) {
    return { id: safeId, status: 'failed', error: redactSecrets(err?.message || 'Read failed') };
  }

  if (!account || account.disabled || account.quota?.is_forbidden === true) {
    return { id: safeId, status: 'skipped', reason: account?.disabled ? 'disabled' : 'forbidden' };
  }

  const email = String(account.email || account.token?.email || opts.fallbackEmail || '').trim();
  const normEmail = email.toLowerCase();
  if (!normEmail) {
    return { id: safeId, status: 'skipped', reason: 'missing_email' };
  }

  const nowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  const cachePath = path.join(paths.cacheDir, `${sha256Hex(normEmail)}.json`);
  const cacheTtlMs =
    opts.force === true
      ? 0
      : Number.isFinite(opts.cacheTtlMs)
        ? opts.cacheTtlMs
        : DEFAULT_CACHE_TTL_MS;
  if (isCacheFresh(cachePath, nowMs, cacheTtlMs)) {
    return { id: safeId, status: 'cached' };
  }

  const profile = resolveClientProfile();
  let didForceRefresh = false;

  const executeCockpitFlow = async (forceRefresh) => {
    const auth = await ensureFreshAccessToken(safeId, account, opts, forceRefresh);
    account = auth.account;
    if (auth.tokenRefreshed) didForceRefresh = true;

    const preferredProjectId = validCloudCodeProjectId(
      account.token?.project_id || account.quota?.project_id
    );
    const initialIsGcpTos = Boolean(account.token?.is_gcp_tos ?? account.quota?.is_gcp_tos);
    const lcaBaseUrl = resolveCloudCodeBaseUrl({
      isGcpTos: initialIsGcpTos,
      preferredProjectId,
    });

    // Step 1: loadCodeAssist (exact Cockpit Tools headers & full metadata payload)
    const lcaRes = await postCloudCodeSingle(
      lcaBaseUrl,
      'v1internal:loadCodeAssist',
      buildLoadCodeAssistPayload(profile, preferredProjectId),
      {
        Authorization: `Bearer ${auth.accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': profile.loadCodeAssistUserAgent,
        'x-goog-api-client': profile.xGoogApiClient,
        Accept: '*/*',
        'Accept-Encoding': 'gzip, deflate, br',
      },
      opts
    );

    if (lcaRes.status === 401) {
      const err = new Error('UNAUTHORIZED');
      err.code = 'UNAUTHORIZED';
      throw err;
    }
    if (lcaRes.status === 429) {
      return { rateLimited: true };
    }

    const setup = lcaRes.ok && lcaRes.data && typeof lcaRes.data === 'object' ? lcaRes.data : null;
    const rawRespProject =
      typeof setup?.cloudaicompanionProject === 'string'
        ? setup.cloudaicompanionProject
        : setup?.cloudaicompanionProject?.id;
    const effectiveProjectId = validCloudCodeProjectId(rawRespProject) || preferredProjectId;
    const tierInfo = extractTierFromLoadCodeAssist(setup);
    const subscriptionTier =
      tierInfo?.tierId ||
      tierInfo?.tier ||
      account.quota?.subscription_tier ||
      null;
    const resolvedIsGcpTos =
      typeof setup?.gcpManaged === 'boolean' ? setup.gcpManaged : initialIsGcpTos;

    if (setup) {
      persistLoadCodeAssistTier(safeId, setup, tierInfo, opts);
    }

    const quotaBaseUrl = resolveCloudCodeBaseUrl({
      isGcpTos: resolvedIsGcpTos,
      preferredProjectId: effectiveProjectId,
    });
    const quotaHeaders = {
      Authorization: `Bearer ${auth.accessToken}`,
      'Content-Type': 'application/json',
      'User-Agent': profile.cloudCodeUserAgent,
      'Accept-Encoding': 'gzip',
    };
    const quotaBody = effectiveProjectId ? { project: effectiveProjectId } : {};

    // Step 2: fetchAvailableModels (sequential, exact Cockpit Tools aidev_client headers)
    const modelsRes = await postCloudCodeSingle(
      quotaBaseUrl,
      'v1internal:fetchAvailableModels',
      quotaBody,
      quotaHeaders,
      opts
    );

    if (modelsRes.status === 401) {
      const err = new Error('UNAUTHORIZED');
      err.code = 'UNAUTHORIZED';
      throw err;
    }
    if (modelsRes.status === 429) {
      return { rateLimited: true };
    }
    if (modelsRes.status === 403) {
      const denial = parseExplicitDenial(403, modelsRes.text);
      if (denial.explicitDenial) {
        return { explicitDenial: denial.reason || 'FORBIDDEN' };
      }
    }

    const availablePayload =
      modelsRes.ok && modelsRes.data?.models && typeof modelsRes.data.models === 'object'
        ? modelsRes.data
        : null;

    // Step 3: retrieveUserQuotaSummary (sequential; skip guaranteed 403 on free-tier when models already succeeded)
    const isFreeTier = /^(?:(?:g1-)?free-tier|free)$/i.test(String(subscriptionTier || '').trim());
    let summaryRes = { ok: false, status: 0, data: null, text: '' };
    if (!isFreeTier || !availablePayload) {
      summaryRes = await postCloudCodeSingle(
        quotaBaseUrl,
        'v1internal:retrieveUserQuotaSummary',
        quotaBody,
        quotaHeaders,
        opts
      ).catch(() => ({ ok: false, status: 0, data: null, text: '' }));
      if (summaryRes.status === 401) {
        const err = new Error('UNAUTHORIZED');
        err.code = 'UNAUTHORIZED';
        throw err;
      }
      if (summaryRes.status === 403) {
        const denial = parseExplicitDenial(403, summaryRes.text);
        if (denial.explicitDenial && !availablePayload) {
          return { explicitDenial: denial.reason || 'FORBIDDEN' };
        }
      }
    }

    return {
      effectiveProjectId,
      tierInfo,
      availablePayload,
      modelsRes,
      summaryRes,
    };
  };

  let fetched;
  try {
    fetched = await executeCockpitFlow(false);
  } catch (err) {
    if (err?.code === 'UNAUTHORIZED' && !didForceRefresh) {
      try {
        fetched = await executeCockpitFlow(true);
      } catch (retryErr) {
        return {
          id: safeId,
          status: 'failed',
          error: redactSecrets(retryErr?.message || 'Unauthorized'),
        };
      }
    } else {
      return {
        id: safeId,
        status: 'failed',
        error: redactSecrets(err?.message || 'Quota request failed'),
      };
    }
  }

  if (fetched?.rateLimited) {
    return { id: safeId, status: 'failed', error: 'RATE_LIMITED_429' };
  }
  if (fetched?.explicitDenial) {
    return { id: safeId, status: 'skipped', reason: fetched.explicitDenial };
  }

  const { effectiveProjectId, tierInfo, availablePayload, modelsRes, summaryRes } = fetched;
  const rawSummary = summaryRes?.ok ? (summaryRes.data?.quotaSummary ?? summaryRes.data) : null;
  const hasSummary = Boolean(
    rawSummary && (Array.isArray(rawSummary.groups) || Array.isArray(rawSummary.buckets))
  );

  if (!availablePayload && !hasSummary) {
    return {
      id: safeId,
      status: 'failed',
      error: `QUOTA_HTTP_${modelsRes?.status || summaryRes?.status || 0}`,
    };
  }

  const writeNowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  const mergedPayload = availablePayload
    ? { ...availablePayload, ...(hasSummary ? { quota_summary: rawSummary } : {}) }
    : { quota_summary: rawSummary };

  const cacheEnvelope = {
    version: 2,
    source: 'authorized',
    customSource: 'desktop',
    email,
    projectId: effectiveProjectId || null,
    ...(tierInfo
      ? {
          tier: tierInfo.tier,
          tierId: tierInfo.tierId,
          tierName: tierInfo.tierName,
          subscriptionTier: tierInfo.tierId || tierInfo.tier,
        }
      : {}),
    updatedAt: Math.floor(writeNowMs),
    payload: mergedPayload,
  };

  try {
    atomicWriteFile(cachePath, JSON.stringify(cacheEnvelope, null, 2), { mode: 0o600 });
  } catch (err) {
    return {
      id: safeId,
      status: 'failed',
      error: redactSecrets(err?.message || 'Cache write failed'),
    };
  }

  return { id: safeId, status: 'refreshed' };
}

async function runWithConcurrency(items, concurrency, worker) {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array(items.length);
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx], idx);
    }
  };

  await Promise.all(Array.from({ length: limit }, () => runWorker()));
  return results;
}

async function executeRefreshAllQuotasLive(opts = {}) {
  const startedAt = Date.now();
  const paths = resolvePaths(opts);
  const { rows } = readSqliteSummaries(paths.sqlitePath);
  const concurrency =
    Number.isInteger(opts.concurrency) && opts.concurrency > 0 ? opts.concurrency : DEFAULT_CONCURRENCY;
  const interAccountDelayMs = Number.isFinite(opts.interAccountDelayMs)
    ? Math.max(0, opts.interAccountDelayMs)
    : DEFAULT_INTER_ACCOUNT_DELAY_MS;
  const sleepFn = opts.sleepFn || defaultSleep;

  let networkCallsMade = 0;
  const outcomes = await runWithConcurrency(rows, concurrency, async (row) => {
    if (concurrency === 1 && interAccountDelayMs > 0 && networkCallsMade > 0) {
      await sleepFn(interAccountDelayMs);
    }
    const outcome = await refreshAccountQuota(String(row.account_id), {
      ...opts,
      fallbackEmail: row.email,
    });
    if (outcome?.status === 'refreshed' || outcome?.status === 'failed') {
      networkCallsMade += 1;
    }
    return outcome;
  });

  let refreshedCount = 0;
  let cachedCount = 0;
  let failedCount = 0;
  let skippedCount = 0;
  for (const o of outcomes) {
    if (o?.status === 'refreshed') refreshedCount += 1;
    else if (o?.status === 'cached') cachedCount += 1;
    else if (o?.status === 'skipped') skippedCount += 1;
    else failedCount += 1;
  }

  invalidateCredentialCache();
  const nowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  const data = await listAccounts({ ...opts, nowMs });
  const activeTotal = rows.length - skippedCount;
  const ok = activeTotal === 0 || refreshedCount > 0 || cachedCount > 0;

  return {
    ok,
    refreshedCount,
    cachedCount,
    failedCount,
    skippedCount,
    totalCount: rows.length,
    elapsedMs: Date.now() - startedAt,
    ...(ok ? {} : { error: 'Canlı kota yenilenemedi' }),
    ...data,
  };
}

/**
 * Directly refresh live quotas for all enabled accounts using Cockpit Tools's exact
 * Cloud Code protocol (official headers, full metadata, aicode-consumers filtering,
 * sequential per-account pacing, 60s anti-spam cache TTL, and forbidden/denial guards).
 */
export function refreshAllQuotasLive(opts = {}) {
  if (opts.singleFlight === false) {
    return executeRefreshAllQuotasLive(opts);
  }
  if (liveRefreshInFlight) {
    return liveRefreshInFlight;
  }
  const task = executeRefreshAllQuotasLive(opts).finally(() => {
    if (liveRefreshInFlight === task) {
      liveRefreshInFlight = null;
    }
  });
  liveRefreshInFlight = task;
  return task;
}

function isTierEntryFresh(entry, nowMs, tierTtlMs, unresolvedTtlMs) {
  if (!entry || typeof entry !== 'object') return false;
  const refMs = entry.tier ? (entry.updatedAtMs || entry.checkedAtMs || 0) : (entry.checkedAtMs || 0);
  if (refMs <= 0) return false;
  const age = nowMs - refMs;
  const ttl = entry.tier ? tierTtlMs : unresolvedTtlMs;
  return age >= 0 && age < ttl;
}

async function executeSyncAccountTiers(opts = {}) {
  const startedAt = Date.now();
  const paths = resolvePaths(opts);
  const { rows, indexCurrentId } = readSqliteSummaries(paths.sqlitePath);
  if (!rows.length) {
    return {
      ok: true,
      updatedCount: 0,
      changedCount: 0,
      cachedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      totalCount: 0,
      elapsedMs: Date.now() - startedAt,
    };
  }

  const verified = getVerifiedTiers(opts);
  const nowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
  const tierTtlMs =
    opts.force === true
      ? 0
      : Number.isFinite(opts.tierTtlMs)
        ? Math.max(0, opts.tierTtlMs)
        : DEFAULT_TIER_TTL_MS;
  const unresolvedTtlMs =
    opts.force === true
      ? 0
      : Number.isFinite(opts.unresolvedTtlMs)
        ? Math.max(0, opts.unresolvedTtlMs)
        : DEFAULT_UNRESOLVED_TIER_TTL_MS;
  const interAccountDelayMs = Number.isFinite(opts.interAccountDelayMs)
    ? Math.max(0, opts.interAccountDelayMs)
    : DEFAULT_INTER_ACCOUNT_DELAY_MS;
  const sleepFn = opts.sleepFn || defaultSleep;

  let priorityId = typeof opts.activeId === 'string' && opts.activeId ? opts.activeId : indexCurrentId;
  if (!priorityId) {
    try {
      const listed = await listAccounts({ ...opts, nowMs });
      priorityId = listed.activeId || null;
    } catch {}
  }

  const orderedRows = [...rows];
  if (priorityId) {
    const idx = orderedRows.findIndex((r) => String(r.account_id) === priorityId);
    if (idx > 0) {
      const [activeRow] = orderedRows.splice(idx, 1);
      orderedRows.unshift(activeRow);
    }
  }

  const profile = resolveClientProfile();
  let updatedCount = 0;
  let changedCount = 0;
  let cachedCount = 0;
  let skippedCount = 0;
  let failedCount = 0;
  let networkCallsMade = 0;

  for (const row of orderedRows) {
    const safeId = String(row.account_id ?? '').trim();
    if (!isSafeAccountId(safeId)) {
      skippedCount += 1;
      continue;
    }
    const prevEntry = verified[safeId] || null;
    const checkNowMs = typeof opts.nowFn === 'function' ? opts.nowFn() : Date.now();
    if (isTierEntryFresh(prevEntry, checkNowMs, tierTtlMs, unresolvedTtlMs)) {
      cachedCount += 1;
      continue;
    }

    const accPath = path.join(paths.accountsDir, `${safeId}.json`);
    if (!fs.existsSync(accPath)) {
      skippedCount += 1;
      continue;
    }
    let account;
    try {
      ({ account } = readAccountRecord(safeId, opts));
    } catch {
      failedCount += 1;
      continue;
    }
    if (!account || account.disabled || account.quota?.is_forbidden === true) {
      skippedCount += 1;
      continue;
    }

    if (interAccountDelayMs > 0 && networkCallsMade > 0) {
      await sleepFn(interAccountDelayMs);
    }
    networkCallsMade += 1;

    try {
      const res = await fetchLoadCodeAssistWithRetry(safeId, account, profile, opts);
      if (res.rateLimited) {
        failedCount += 1;
        break;
      }
      if (!res.setup) {
        failedCount += 1;
        continue;
      }
      const prevTier = prevEntry?.tier || null;
      persistLoadCodeAssistTier(safeId, res.setup, res.tierInfo, opts);
      if (res.tierInfo?.tier) {
        updatedCount += 1;
        const changed = prevTier !== res.tierInfo.tier;
        if (changed) changedCount += 1;
        if (typeof opts.onTierUpdated === 'function') {
          try {
            await opts.onTierUpdated({
              accountId: safeId,
              isActive: safeId === priorityId,
              tier: res.tierInfo.tier,
              tierId: res.tierInfo.tierId,
              changed,
            });
          } catch {}
        }
      } else {
        skippedCount += 1;
      }
    } catch {
      failedCount += 1;
    }
  }

  return {
    ok: failedCount === 0 || updatedCount > 0 || cachedCount > 0,
    updatedCount,
    changedCount,
    cachedCount,
    skippedCount,
    failedCount,
    totalCount: rows.length,
    elapsedMs: Date.now() - startedAt,
  };
}

export function syncAccountTiers(opts = {}) {
  if (opts.singleFlight === false) {
    return executeSyncAccountTiers(opts);
  }
  if (tierSyncInFlight) {
    return tierSyncInFlight;
  }
  const task = executeSyncAccountTiers(opts).finally(() => {
    if (tierSyncInFlight === task) {
      tierSyncInFlight = null;
    }
  });
  tierSyncInFlight = task;
  return task;
}
