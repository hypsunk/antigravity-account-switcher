(() => {
  'use strict';

  const GLOBAL_KEY = '__agAccountSwitcherUi';
  const STYLE_ID = 'ag-account-switcher-style';
  const POPOVER_ID = 'ag-as-popover';
  const TOAST_ID = 'ag-as-toast';
  const ROOT_ATTR = 'data-ag-as-node';
  const OWNED_ATTR = 'data-ag-owned';
  const FOOTER_ATTR = 'data-ag-as-footer';
  const COLLAPSED_ATTR = 'data-ag-as-collapsed';
  const COMPACT_ATTR = 'data-ag-as-compact';
  const SETTINGS_ATTR = 'data-ag-as-settings';

  // Clean up previous instance cleanly for hot-reload idempotency
  try {
    if (window[GLOBAL_KEY] && typeof window[GLOBAL_KEY].destroy === 'function') {
      window[GLOBAL_KEY].destroy();
    }
  } catch {
    // ignore hot-reload cleanup error
  }

  const NO_TRANSLATE_ATTRS = {
    [OWNED_ATTR]: '1',
    [ROOT_ATTR]: '1',
    translate: 'no',
    'data-no-translate': 'true',
    'data-ag-localization-skip': 'true',
    'data-agy-no-translate': 'true',
    'data-antigravity-zh-skip': '1',
  };

  function markOwned(el) {
    if (!el) return el;
    for (const [k, v] of Object.entries(NO_TRANSLATE_ATTRS)) {
      el.setAttribute(k, v);
    }
    return el;
  }

  function createEl(tag, className, attrs) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    markOwned(el);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v !== undefined && v !== null) el.setAttribute(k, String(v));
      }
    }
    return el;
  }

  function createSvg(width, height, pathNodes, extraAttrs) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.style.flexShrink = '0';
    if (extraAttrs) {
      for (const [k, v] of Object.entries(extraAttrs)) {
        svg.setAttribute(k, String(v));
      }
    }
    for (const item of pathNodes) {
      const node = document.createElementNS('http://www.w3.org/2000/svg', item.tag);
      for (const [k, v] of Object.entries(item.attrs)) {
        node.setAttribute(k, String(v));
      }
      svg.appendChild(node);
    }
    return markOwned(svg);
  }

  function editIconSvg(size) {
    return createSvg(size || 12, size || 12, [
      { tag: 'path', attrs: { d: 'M12 20h9' } },
      { tag: 'path', attrs: { d: 'M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z' } },
    ]);
  }

  function refreshIconSvg(size) {
    return createSvg(size || 12, size || 12, [
      { tag: 'path', attrs: { d: 'M21 12a9 9 0 1 1-2.64-6.36' } },
      { tag: 'polyline', attrs: { points: '21 3 21 9 15 9' } },
    ]);
  }

  function liveRefreshIconSvg(size) {
    return createSvg(size || 11.5, size || 11.5, [
      { tag: 'path', attrs: { d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8' } },
      { tag: 'path', attrs: { d: 'M21 3v5h-5' } },
      { tag: 'path', attrs: { d: 'M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16' } },
      { tag: 'path', attrs: { d: 'M3 21v-5h5' } },
    ]);
  }

  function gripIconSvg(size) {
    return createSvg(
      size || 12,
      size || 12,
      [
        { tag: 'circle', attrs: { cx: '9', cy: '6', r: '1.35', fill: 'currentColor', stroke: 'none' } },
        { tag: 'circle', attrs: { cx: '15', cy: '6', r: '1.35', fill: 'currentColor', stroke: 'none' } },
        { tag: 'circle', attrs: { cx: '9', cy: '12', r: '1.35', fill: 'currentColor', stroke: 'none' } },
        { tag: 'circle', attrs: { cx: '15', cy: '12', r: '1.35', fill: 'currentColor', stroke: 'none' } },
        { tag: 'circle', attrs: { cx: '9', cy: '18', r: '1.35', fill: 'currentColor', stroke: 'none' } },
        { tag: 'circle', attrs: { cx: '15', cy: '18', r: '1.35', fill: 'currentColor', stroke: 'none' } },
      ],
      { 'stroke-width': '0' }
    );
  }

  function chevronUpSvg(size) {
    return createSvg(
      size || 10,
      size || 10,
      [{ tag: 'polyline', attrs: { points: '18 15 12 9 6 15' } }],
      { 'stroke-width': '2.2' }
    );
  }

  function chevronDownSvg(size) {
    return createSvg(
      size || 10,
      size || 10,
      [{ tag: 'polyline', attrs: { points: '6 9 12 15 18 9' } }],
      { 'stroke-width': '2.2' }
    );
  }

  function eyeOffIconSvg(size) {
    return createSvg(size || 12, size || 12, [
      { tag: 'path', attrs: { d: 'M9.88 9.88a3 3 0 1 0 4.24 4.24' } },
      { tag: 'path', attrs: { d: 'M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68' } },
      { tag: 'path', attrs: { d: 'M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61' } },
      { tag: 'line', attrs: { x1: '2', y1: '2', x2: '22', y2: '22' } },
    ]);
  }

  function eyeIconSvg(size) {
    return createSvg(size || 12, size || 12, [
      { tag: 'path', attrs: { d: 'M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z' } },
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3' } },
    ]);
  }

  function sortIconSvg(size) {
    return createSvg(size || 11.5, size || 11.5, [
      { tag: 'path', attrs: { d: 'M3 16l4 4 4-4' } },
      { tag: 'path', attrs: { d: 'M7 20V4' } },
      { tag: 'path', attrs: { d: 'M11 4h10' } },
      { tag: 'path', attrs: { d: 'M11 8h7' } },
      { tag: 'path', attrs: { d: 'M11 12h4' } },
    ]);
  }

  // =========================================================================
  // RPC BRIDGE & LIVE PUSH HANDLER
  // =========================================================================
  let rpcSeq = 0;
  const pendingRpc = new Map();

  function resolveRpc(id, rawJson) {
    const entry = pendingRpc.get(id);
    if (!entry) return;
    pendingRpc.delete(id);
    clearTimeout(entry.timer);
    try {
      const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
      entry.resolve(parsed);
    } catch (err) {
      entry.reject(err);
    }
  }

  window.__agAccountSwitcherResolve = resolveRpc;

  function handlePushUpdate(rawPayload) {
    if (destroyed || !rawPayload) return;
    let data = rawPayload;
    if (typeof rawPayload === 'string') {
      try {
        data = JSON.parse(rawPayload);
      } catch {
        return;
      }
    }
    if (data && data.ok && Array.isArray(data.accounts)) {
      if (isDragActive()) {
        deferredPushUpdate = data;
        return;
      }
      if (reorderInFlight) {
        return;
      }
      const nextActiveId = data.activeId || null;
      if (state.activeId && nextActiveId && nextActiveId !== state.activeId) {
        state.liveQuota = null;
      }
      state.accounts = data.accounts;
      state.activeId = nextActiveId;
      syncOrderMetaFromResponse(data);
      if (!state.accounts.some((a) => a.hidden)) state.showHidden = false;
      state.loading = false;
      syncFromPulseShadowDom();
      updateFooterContent();
      if (state.popoverOpen && !state.editingAccountId) {
        renderPopover();
      }
    }
  }

  window.__agAccountSwitcherOnUpdate = handlePushUpdate;

  function waitForBridge(maxWaitMs) {
    if (typeof window.__agAccountSwitcherCall === 'function') {
      return Promise.resolve(window.__agAccountSwitcherCall);
    }
    return new Promise((resolve) => {
      const started = Date.now();
      const iv = setInterval(() => {
        if (destroyed) {
          clearInterval(iv);
          resolve(null);
          return;
        }
        if (typeof window.__agAccountSwitcherCall === 'function') {
          clearInterval(iv);
          resolve(window.__agAccountSwitcherCall);
          return;
        }
        if (Date.now() - started >= maxWaitMs) {
          clearInterval(iv);
          resolve(null);
        }
      }, 100);
    });
  }

  async function rpcCall(action, payload) {
    if (destroyed) return { ok: false, error: 'UI destroyed' };
    const callFn = await waitForBridge(3000);
    if (typeof callFn !== 'function') {
      return { ok: false, error: 'RPC bağlantısı hazır değil' };
    }
    const id = `ag_as_${++rpcSeq}_${Date.now().toString(36)}`;
    const timeoutMs = action === 'refresh-live' ? 90000 : action === 'switch-account' ? 45000 : 15000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingRpc.delete(id);
        reject(new Error(`RPC timeout (${action})`));
      }, timeoutMs);
      pendingRpc.set(id, { resolve, reject, timer });
      try {
        callFn(JSON.stringify({ id, action, payload: payload || {} }));
      } catch (err) {
        clearTimeout(timer);
        pendingRpc.delete(id);
        reject(err);
      }
    });
  }

  // =========================================================================
  // STATE & FORMATTING HELPERS
  // =========================================================================
  let destroyed = false;
  const state = {
    accounts: [],
    activeId: null,
    hasCustomOrder: false,
    showHidden: false,
    liveQuota: null, // { quota5h, quotaWeekly, reset5h, resetWeekly, updatedAtMs }
    loading: true,
    isRefreshing: false,
    isLiveRefreshing: false,
    isSwitching: false,
    switchingTargetId: null,
    popoverOpen: false,
    editingAccountId: null,
    editingDraft: '',
    editingSessionId: 0,
    toast: null, // { message, tone: 'info' | 'error' }
  };

  let toastTimer = null;
  let mountRaf = 0;
  let startupRetryTimer = null;
  let liveQuotaTimer = null;
  let sidebarResizeObs = null;
  let domObserver = null;
  let htmlAttrObserver = null;
  let pulseShadowObs = null;
  let pulseObservedHost = null;
  let prevPulseBridge = null;
  let ourPulseBridge = null;
  let lastBridgeAtMs = 0;
  let livePollInFlight = false;
  let lastFooterClockSig = '';
  let lastPopoverClockSig = '';
  let reorderInFlight = false;
  let reorderFlushPromise = null;
  let pendingReorderIds = null;
  let reorderRollbackAccounts = null;
  let reorderRollbackCustomOrder = false;
  let dragState = null;
  let dragAutoScrollRaf = 0;
  let deferredPushUpdate = null;
  let suppressRowClickUntil = 0;
  let suppressOutsideClickUntil = 0;

  function isDragActive() {
    return Boolean(dragState && dragState.active);
  }

  // Mounted DOM references
  let footerContainer = null;
  let settingsBtn = null;
  let triggerBtn = null;
  let labelSlot = null;
  let labelTextEl = null;
  let tierBadgeEl = null;
  let quotaSlot = null;
  let sep2 = null;
  let fallbackWrap = null;
  let fallbackOrigParent = null;
  let fallbackOrigNext = null;
  let popoverEl = null;
  let toastEl = null;
  let styleEl = null;

  function formatTier(tier) {
    if (!tier || typeof tier !== 'string') return '';
    const t = tier.trim();
    const low = t.toLowerCase();
    if (!low || /^(?:antigravity|google\s*ai|unknown|none|null|undefined|n\/a|-)$/.test(low)) return '';
    if (/\bultra\b|g\d+-ultra|ultra[-_]?(?:tier|lite)/i.test(low)) return 'ULTRA';
    if (/\b(?:team|enterprise|workspace)\b|-(?:team|enterprise|workspace)(?:-|$)/i.test(low)) return 'TEAM';
    if (/\bpro\b|g\d+-pro|pro[-_]?tier/i.test(low)) return 'PRO';
    if (/\bplus\b|g\d+-plus|plus[-_]?tier/i.test(low)) return 'PLUS';
    if (/\b(?:free|starter)\b|g\d+-free|free[-_]?tier/i.test(low)) return 'FREE';
    if (/\bstandard\b|standard[-_]?tier/i.test(low)) return 'STANDARD';
    return t.replace(/^g\d+-/i, '').replace(/-tier$/i, '').toUpperCase().slice(0, 10);
  }

  function formatQuotaPct(val) {
    if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
    const clamped = Math.max(0, Math.min(100, Math.round(val)));
    return `${clamped}%`;
  }

  function parseResetMs(val) {
    if (val === null || val === undefined || val === '') return null;
    if (typeof val === 'number') {
      if (!Number.isFinite(val) || val <= 0) return null;
      const ms = val >= 1e9 && val < 1e12 ? val * 1000 : val;
      return Math.floor(ms);
    }
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        return parseResetMs(Number(trimmed));
      }
      if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
        const ms = Date.parse(trimmed);
        return Number.isFinite(ms) && ms > 0 ? Math.floor(ms) : null;
      }
    }
    return null;
  }

  function formatResetTime(val, nowMs) {
    if (val === null || val === undefined || val === '') return '';
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    const targetMs = parseResetMs(val);
    if (targetMs !== null) {
      const diffMs = targetMs - now;
      if (diffMs <= 0) return 'Hazır';
      if (diffMs < 60000) return '<1m';
      const mins = Math.floor(diffMs / 60000);
      if (mins < 60) return `${mins}m`;
      const hours = Math.floor(mins / 60);
      const remMins = mins % 60;
      if (hours < 24) return remMins > 0 ? `${hours}h ${remMins}m` : `${hours}h`;
      const days = Math.floor(hours / 24);
      const remHours = hours % 24;
      return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
    }
    return typeof val === 'string' ? val.trim() : '';
  }

  function appendQuotaPairNodes(container, q5h, qWeek) {
    const q5hStr = formatQuotaPct(q5h);
    const qWeekStr = formatQuotaPct(qWeek);

    const p1 = createEl('span', 'ag-as-q-pair');
    const t1 = createEl('span', 'ag-as-q-tag');
    t1.textContent = '5h';
    const v1 = createEl('span', 'ag-as-q-val');
    v1.textContent = q5hStr;
    p1.appendChild(t1);
    p1.appendChild(v1);

    const dot = createEl('span', 'ag-as-q-dot');
    dot.textContent = '·';

    const p2 = createEl('span', 'ag-as-q-pair');
    const t2 = createEl('span', 'ag-as-q-tag');
    t2.textContent = '7d';
    const v2 = createEl('span', 'ag-as-q-val');
    v2.textContent = qWeekStr;
    p2.appendChild(t2);
    p2.appendChild(v2);

    container.appendChild(p1);
    container.appendChild(dot);
    container.appendChild(p2);
  }

  function getActiveAccount() {
    if (!state.accounts.length) return null;
    return (
      state.accounts.find((a) => a.id === state.activeId) ||
      state.accounts.find((a) => a.isCurrent) ||
      state.accounts[0]
    );
  }

  function getDisplayLabel(acc) {
    if (!acc) return state.loading ? 'Hesap...' : 'Hesap';
    return (acc.label || acc.defaultLabel || 'Hesap').trim();
  }

  function isAccountActive(acc) {
    if (!acc) return false;
    return state.activeId ? acc.id === state.activeId : !!acc.isCurrent;
  }

  function syncOrderMetaFromResponse(data) {
    if (!data || typeof data !== 'object') return;
    if (typeof data.hasCustomOrder === 'boolean') {
      state.hasCustomOrder = data.hasCustomOrder;
    } else if (Array.isArray(data.order)) {
      state.hasCustomOrder = data.order.length > 0;
    }
  }

  function quotaRankValue(val) {
    return typeof val === 'number' && Number.isFinite(val) ? val : -1;
  }

  function compareUiAccountsByQuota(a, b, nowMs) {
    const disA = a?.disabled ? 1 : 0;
    const disB = b?.disabled ? 1 : 0;
    if (disA !== disB) return disA - disB;
    const effA = getEffectiveQuota(a, nowMs);
    const effB = getEffectiveQuota(b, nowMs);
    const q5A = quotaRankValue(effA.quota5h);
    const q5B = quotaRankValue(effB.quota5h);
    if (q5A !== q5B) return q5B - q5A;
    const qWA = quotaRankValue(effA.quotaWeekly);
    const qWB = quotaRankValue(effB.quotaWeekly);
    if (qWA !== qWB) return qWB - qWA;
    return 0;
  }

  function getDisplayAccounts(nowMs) {
    if (!state.accounts.length) return [];
    if (state.hasCustomOrder) return state.accounts.slice();
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    return state.accounts.slice().sort((a, b) => compareUiAccountsByQuota(a, b, now));
  }

  function getVisibleAccounts(nowMs) {
    return getDisplayAccounts(nowMs).filter((a) => !a.hidden);
  }

  function getHiddenAccountsList(nowMs) {
    return getDisplayAccounts(nowMs).filter((a) => Boolean(a.hidden));
  }

  function getEffectiveQuota(acc, nowMs) {
    const now = typeof nowMs === 'number' ? nowMs : Date.now();
    if (!acc) {
      return state.liveQuota || { quota5h: null, quotaWeekly: null, reset5h: null, resetWeekly: null };
    }
    const isAct = isAccountActive(acc);
    const lq = isAct ? state.liveQuota : null;
    const hasLive5h = Boolean(lq && lq.quota5h !== null && lq.quota5h !== undefined);
    const hasLiveWk = Boolean(lq && lq.quotaWeekly !== null && lq.quotaWeekly !== undefined);
    let q5 = hasLive5h ? lq.quota5h : (acc.quota5h ?? null);
    let qW = hasLiveWk ? lq.quotaWeekly : (acc.quotaWeekly ?? null);

    const lqR5Ms = parseResetMs(lq?.reset5h);
    const lqRWMs = parseResetMs(lq?.resetWeekly);
    let r5Ms = lqR5Ms ?? parseResetMs(acc.reset5hAtMs) ?? parseResetMs(acc.reset5h);
    let rWMs = lqRWMs ?? parseResetMs(acc.resetWeeklyAtMs) ?? parseResetMs(acc.resetWeekly);

    const staleDisk5h =
      !lqR5Ms &&
      r5Ms !== null &&
      r5Ms <= now &&
      hasLive5h &&
      lq.quota5h < 100 &&
      (lq.updatedAtMs || 0) > r5Ms;
    const staleDiskWk =
      !lqRWMs &&
      rWMs !== null &&
      rWMs <= now &&
      hasLiveWk &&
      lq.quotaWeekly < 100 &&
      (lq.updatedAtMs || 0) > rWMs;

    if (staleDisk5h) r5Ms = null;
    if (staleDiskWk) rWMs = null;

    const weeklyExpired = Boolean(rWMs && rWMs <= now);
    const fiveExpired = Boolean(r5Ms && r5Ms <= now);

    let r5 = r5Ms ? formatResetTime(r5Ms, now) : (staleDisk5h ? null : (lq?.reset5h || acc.reset5h || null));
    let rW = rWMs ? formatResetTime(rWMs, now) : (staleDiskWk ? null : (lq?.resetWeekly || acc.resetWeekly || null));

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
    };
  }

  // =========================================================================
  // ZERO-DISK-WRITE LIVE IN-MEMORY QUOTA SYNC (GRAVITYPRISM PARITY)
  // =========================================================================
  function pickPrismQuotaGroup(groups, model) {
    if (!Array.isArray(groups) || !groups.length) return null;
    const ml = String(model || '');
    const key = /argon/i.test(ml)
      ? 'argon'
      : /claude|anthropic|sonnet|opus|haiku|gpt/i.test(ml)
        ? 'claude'
        : 'gemini';
    return (
      groups.find((g) => {
        const s = `${g?.id || ''} ${g?.name || ''}`;
        if (key === 'argon') return /argon|wtu/i.test(s);
        if (key === 'claude') return /claude|anthropic|gpt|openai|\b3p\b/i.test(s);
        return /gemini|google/i.test(s);
      }) ||
      groups.find((g) => /gemini|google/i.test(`${g?.id || ''} ${g?.name || ''}`)) ||
      groups[0] ||
      null
    );
  }

  function readPrismWindowPct(winObj) {
    if (!winObj || winObj.available === false || winObj.disabled) return null;
    if (winObj.expired) return 100;
    const raw = winObj.remaining ?? winObj.remainingFraction;
    if (raw !== null && raw !== undefined && raw !== '') {
      const v = Number(raw);
      if (Number.isFinite(v) && v >= 0 && v <= 1) {
        return Math.max(0, Math.min(100, Math.round(v * 100)));
      }
    }
    const pct = winObj.remainingPct;
    if (pct !== null && pct !== undefined && pct !== '') {
      const p = Number(pct);
      if (Number.isFinite(p) && p >= 0 && p <= 100) {
        return Math.max(0, Math.min(100, Math.round(p)));
      }
    }
    return null;
  }

  function applyLiveQuota(patch) {
    if (destroyed || !patch) return;
    const now = Date.now();
    const prev = state.liveQuota || {};
    const next5h = patch.quota5h !== undefined && patch.quota5h !== null ? patch.quota5h : (prev.quota5h ?? null);
    const nextWk = patch.quotaWeekly !== undefined && patch.quotaWeekly !== null ? patch.quotaWeekly : (prev.quotaWeekly ?? null);
    let nextR5 = patch.reset5h || prev.reset5h || null;
    let nextRW = patch.resetWeekly || prev.resetWeekly || null;

    if (!patch.reset5h && nextR5 && next5h !== null && next5h < 100) {
      const prevR5Ms = parseResetMs(nextR5);
      if (prevR5Ms !== null && prevR5Ms <= now) nextR5 = null;
    }
    if (!patch.resetWeekly && nextRW && nextWk !== null && nextWk < 100) {
      const prevRWMs = parseResetMs(nextRW);
      if (prevRWMs !== null && prevRWMs <= now) nextRW = null;
    }

    if (next5h === null && nextWk === null) return;
    const changed =
      prev.quota5h !== next5h ||
      prev.quotaWeekly !== nextWk ||
      prev.reset5h !== nextR5 ||
      prev.resetWeekly !== nextRW;

    state.liveQuota = {
      quota5h: next5h,
      quotaWeekly: nextWk,
      reset5h: nextR5,
      resetWeekly: nextRW,
      updatedAtMs: now,
    };

    if (changed) {
      updateFooterContent();
      if (state.popoverOpen && !state.editingAccountId && !isDragActive()) {
        renderPopover();
      }
    }
  }

  function applyMetricsSnapshot(snap) {
    if (!snap || typeof snap !== 'object') return false;
    const groups = Array.isArray(snap.groups) ? snap.groups : [];
    if (!groups.length) return false;
    const model = snap.speed?.context?.model || snap.speed?.model || '';
    const qg = pickPrismQuotaGroup(groups, model);
    if (!qg) return false;
    const w5 = qg.windows?.['5h'] || qg.fiveHour || null;
    const wW = qg.windows?.weekly || qg.weekly || null;
    const quota5h = readPrismWindowPct(w5);
    const quotaWeekly = readPrismWindowPct(wW);
    if (quota5h === null && quotaWeekly === null) return false;
    applyLiveQuota({
      quota5h,
      quotaWeekly,
      reset5h: w5?.resetAt ?? w5?.resetTime ?? null,
      resetWeekly: wW?.resetAt ?? wW?.resetTime ?? null,
    });
    return true;
  }

  function findPulseBarHost() {
    const selectors = [
      '#ag-prism-pulse-bar',
      '[data-ag-prism-pulse-bar="true"]',
      '#ag-pulse-status-bar',
      '[data-ag-pulse-bar="true"]',
    ];
    for (const sel of selectors) {
      const list = document.querySelectorAll(sel);
      for (const node of list) {
        if (node && node.shadowRoot && node.style?.display !== 'none') {
          return node;
        }
      }
    }
    return null;
  }

  function parsePctText(text) {
    const m = String(text || '').match(/(\d+(?:\.\d+)?)\s*%/);
    if (!m) return null;
    const n = Number(m[1]);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null;
  }

  function syncFromPulseShadowDom() {
    if (destroyed) return false;
    const host = findPulseBarHost();
    const sr = host?.shadowRoot || null;
    if (!sr) {
      if (pulseShadowObs) {
        pulseShadowObs.disconnect();
        pulseShadowObs = null;
        pulseObservedHost = null;
      }
      return false;
    }

    const fiveEl = sr.getElementById('five-balance');
    const weekEl = sr.getElementById('week-balance');
    const p5 = parsePctText(fiveEl?.textContent);
    const pW = parsePctText(weekEl?.textContent);
    if (p5 !== null || pW !== null) {
      applyLiveQuota({ quota5h: p5, quotaWeekly: pW });
    }

    if (typeof MutationObserver === 'function' && host !== pulseObservedHost) {
      if (pulseShadowObs) pulseShadowObs.disconnect();
      pulseShadowObs = new MutationObserver(() => {
        if (!destroyed) syncFromPulseShadowDom();
      });
      pulseObservedHost = host;
      pulseShadowObs.observe(sr, { childList: true, characterData: true, subtree: true });
    }
    return true;
  }

  function installPulseBridgeTap() {
    if (ourPulseBridge && window.__agPulseExternalBridge === ourPulseBridge) return;
    prevPulseBridge = typeof window.__agPulseExternalBridge === 'function' ? window.__agPulseExternalBridge : null;
    ourPulseBridge = (ev) => {
      try {
        if (typeof prevPulseBridge === 'function') prevPulseBridge(ev);
      } catch {}
      if (destroyed || !ev || typeof ev !== 'object') return;
      if ((ev.event === 'render' || ev.event === 'mount') && ev.data) {
        lastBridgeAtMs = Date.now();
        applyMetricsSnapshot(ev.data);
      }
    };
    try {
      window.__agPulseExternalBridge = ourPulseBridge;
    } catch {}
  }

  function computeClockSignature() {
    const nowMs = Date.now();
    const act = getActiveAccount();
    const effAct = getEffectiveQuota(act, nowMs);
    const fSig = `${act?.id || ''}|${act?.tier || ''}|${effAct.quota5h ?? ''}|${effAct.quotaWeekly ?? ''}|${effAct.reset5h || ''}|${effAct.resetWeekly || ''}`;
    let pSig = '';
    if (state.popoverOpen && state.accounts.length) {
      const ordered = getDisplayAccounts(nowMs);
      pSig = `${state.hasCustomOrder ? '1' : '0'}|${state.showHidden ? '1' : '0'}|` + ordered
        .map((a) => {
          const e = getEffectiveQuota(a, nowMs);
          return `${a.id}:${a.tier || ''}:${a.hidden ? 'H' : 'V'}:${e.quota5h ?? ''}:${e.quotaWeekly ?? ''}:${e.reset5h || ''}:${e.resetWeekly || ''}`;
        })
        .join(';');
    }
    return { fSig, pSig };
  }

  function syncClockTicksInMemory() {
    if (destroyed) return;
    const sigs = computeClockSignature();
    if (sigs.fSig !== lastFooterClockSig) {
      lastFooterClockSig = sigs.fSig;
      updateFooterContent();
    }
    if (state.popoverOpen && !state.editingAccountId && !isDragActive() && sigs.pSig !== lastPopoverClockSig) {
      lastPopoverClockSig = sigs.pSig;
      renderPopover();
    } else if (!state.popoverOpen) {
      lastPopoverClockSig = '';
    }
  }

  async function pollInMemoryQuota() {
    if (destroyed || document.hidden || livePollInFlight) return;
    installPulseBridgeTap();
    const hasBar = syncFromPulseShadowDom();
    syncClockTicksInMemory();
    if (hasBar || Date.now() - lastBridgeAtMs < 2500) return;

    const metricsHost = window.__agPrismMetricsBridge || window.agPulseHost;
    if (!metricsHost || typeof metricsHost.getMetrics !== 'function') return;

    livePollInFlight = true;
    try {
      const cidMatch = (window.location?.pathname || '').match(/\/c\/([\da-f-]{36})/i);
      const cid = cidMatch ? cidMatch[1] : null;
      const snap = await Promise.race([
        Promise.resolve()
          .then(() => metricsHost.getMetrics({ conversationId: cid, force: false }))
          .catch(() => null),
        new Promise((r) => setTimeout(() => r(null), 1500)),
      ]);
      if (!destroyed && snap) {
        applyMetricsSnapshot(snap);
      }
    } finally {
      livePollInFlight = false;
    }
  }

  // =========================================================================
  // CSS INJECTION (MONOCHROME NEUTRALS, 4-THEME + STOCK COMPATIBLE)
  // =========================================================================
  const CSS_TEXT = `
    [${FOOTER_ATTR}="1"] {
      display: flex !important;
      flex-direction: row !important;
      align-items: center !important;
      gap: 4px !important;
      min-height: 31px;
      min-width: 0 !important;
      background: transparent !important;
      background-color: transparent !important;
      border: 0 !important;
      box-shadow: none !important;
    }

    [${FOOTER_ATTR}="1"] .ag-as-micro-wrap {
      display: flex !important;
      flex-direction: row !important;
      align-items: center !important;
      gap: 4px !important;
      width: 100%;
      min-width: 0;
      height: 31px;
      background: transparent !important;
      background-color: transparent !important;
      border: 0 !important;
      box-shadow: none !important;
    }

    [${FOOTER_ATTR}="1"] .ag-as-seg {
      appearance: none;
      border: 0 !important;
      margin: 0;
      background: transparent !important;
      background-color: transparent !important;
      box-shadow: none !important;
      outline: none;
      height: 28px;
      min-height: 28px;
      border-radius: var(--ag-cs-r-md, 6px);
      display: inline-flex;
      align-items: center;
      gap: 4px;
      cursor: pointer;
      color: var(--secondary-foreground, #C4C4CE);
      font-family: var(--font-sans, 'Google Sans Flex', 'Google Sans', 'Inter', 'Segoe UI', system-ui, sans-serif);
      transition: background-color 120ms ease, color 120ms ease;
      user-select: none;
    }

    [${FOOTER_ATTR}="1"] .ag-as-seg:hover,
    [${FOOTER_ATTR}="1"] .ag-as-seg[aria-expanded="true"] {
      background-color: var(--_sv, rgba(255, 255, 255, 0.055)) !important;
      color: var(--foreground, #F2F2F5) !important;
    }

    [${FOOTER_ATTR}="1"] .ag-as-seg:focus-visible {
      outline: 1.5px solid var(--primary, #669DF6);
      outline-offset: -1px;
    }

    [${FOOTER_ATTR}="1"] .ag-as-seg-trigger {
      flex: 1 1 0;
      min-width: 0;
      padding: 0 7px;
      justify-content: space-between;
      gap: 6px;
      text-align: left;
    }

    [${FOOTER_ATTR}="1"] .ag-as-seg-label {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      flex: 1 1 auto;
      min-width: 0;
      padding: 0;
      background: transparent !important;
      border: 0 !important;
      justify-content: flex-start;
      text-align: left;
      font-size: 12.5px;
      font-weight: 500;
    }

    [${FOOTER_ATTR}="1"] .ag-as-label-text {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    [${FOOTER_ATTR}="1"] .ag-as-footer-tier {
      font-size: 9px;
      font-weight: 600;
      letter-spacing: 0.03em;
      padding: 1px 4px;
      border-radius: var(--ag-cs-r-sm, 4px);
      background: var(--_sv, var(--sidebar-muted, rgba(128, 128, 140, 0.14)));
      color: var(--muted-foreground, #8E91A1);
      flex-shrink: 0;
      line-height: 1.25;
      white-space: nowrap;
      transition: color 120ms ease, background-color 120ms ease;
    }

    [${FOOTER_ATTR}="1"] .ag-as-footer-tier[hidden] {
      display: none !important;
    }

    [${FOOTER_ATTR}="1"] .ag-as-seg-trigger:hover .ag-as-footer-tier:not([data-tier="ULTRA"]):not([data-tier="PRO"]):not([data-tier="TEAM"]),
    [${FOOTER_ATTR}="1"] .ag-as-seg-trigger[aria-expanded="true"] .ag-as-footer-tier:not([data-tier="ULTRA"]):not([data-tier="PRO"]):not([data-tier="TEAM"]) {
      color: var(--secondary-foreground, #C4C4CE);
    }

    [${FOOTER_ATTR}="1"] .ag-as-footer-tier[data-tier="ULTRA"],
    #${POPOVER_ID} .ag-as-tier-badge[data-tier="ULTRA"] {
      background: color-mix(in srgb, #d97706 16%, transparent);
      color: color-mix(in srgb, #d97706 68%, var(--foreground, #F2F2F5));
      box-shadow: inset 0 0 0 1px color-mix(in srgb, #d97706 34%, transparent);
      font-weight: 700;
    }

    [${FOOTER_ATTR}="1"] .ag-as-footer-tier[data-tier="PRO"],
    #${POPOVER_ID} .ag-as-tier-badge[data-tier="PRO"] {
      background: color-mix(in srgb, var(--primary, #669DF6) 13%, transparent);
      color: color-mix(in srgb, var(--primary, #669DF6) 72%, var(--foreground, #F2F2F5));
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary, #669DF6) 24%, transparent);
    }

    [${FOOTER_ATTR}="1"] .ag-as-footer-tier[data-tier="TEAM"],
    #${POPOVER_ID} .ag-as-tier-badge[data-tier="TEAM"] {
      background: color-mix(in srgb, #8b5cf6 14%, transparent);
      color: color-mix(in srgb, #8b5cf6 68%, var(--foreground, #F2F2F5));
      box-shadow: inset 0 0 0 1px color-mix(in srgb, #8b5cf6 26%, transparent);
    }

    [${FOOTER_ATTR}="1"] .ag-as-footer-tier[data-tier="FREE"],
    #${POPOVER_ID} .ag-as-tier-badge[data-tier="FREE"] {
      background: var(--_sv, var(--sidebar-muted, rgba(128, 128, 140, 0.12)));
      color: var(--muted-foreground, #8E91A1);
      opacity: 0.84;
    }

    [${FOOTER_ATTR}="1"] .ag-as-seg-quota {
      display: inline-flex;
      align-items: baseline;
      flex: 0 0 auto;
      padding: 0;
      background: transparent !important;
      border: 0 !important;
      justify-content: center;
      font-family: var(--ag-cs-mono-stack, var(--font-mono, 'Google Sans Code', 'Cascadia Code', Consolas, ui-monospace, monospace));
      font-variant-numeric: tabular-nums;
      font-size: 11.5px;
      font-weight: 500;
      color: var(--muted-foreground, #8E91A1);
      white-space: nowrap;
      gap: 0;
    }

    [${FOOTER_ATTR}="1"] .ag-as-seg-trigger:hover .ag-as-seg-quota,
    [${FOOTER_ATTR}="1"] .ag-as-seg-trigger[aria-expanded="true"] .ag-as-seg-quota {
      color: var(--foreground, #F2F2F5);
    }

    [${FOOTER_ATTR}="1"] .ag-as-q-pair {
      display: inline-flex;
      align-items: baseline;
    }

    [${FOOTER_ATTR}="1"] .ag-as-q-tag,
    #${POPOVER_ID} .ag-as-q-tag {
      font-size: 9px;
      font-weight: 500;
      opacity: 0.68;
      margin-right: 2px;
      letter-spacing: 0.01em;
    }

    [${FOOTER_ATTR}="1"] .ag-as-q-dot,
    #${POPOVER_ID} .ag-as-q-dot {
      opacity: 0.45;
      margin: 0 3px;
    }

    [${FOOTER_ATTR}="1"] .ag-as-sep {
      width: 1px;
      height: 12px;
      background: var(--border, rgba(218, 228, 255, 0.12));
      flex-shrink: 0;
      pointer-events: none;
    }

    [${FOOTER_ATTR}="1"] [${SETTINGS_ATTR}="1"] {
      /* Reset Antigravity sidebar-button inline-size containment so width:auto sizes to content */
      container-type: normal !important;
      container-name: none !important;
      contain: none !important;
      flex: 0 0 auto !important;
      flex-grow: 0 !important;
      width: auto !important;
      min-width: 28px !important;
      max-width: none !important;
      height: 28px !important;
      min-height: 28px !important;
      padding: 0 6px !important;
      gap: 5px !important;
      border: 0 !important;
      background: transparent !important;
      background-color: transparent !important;
      box-shadow: none !important;
      border-radius: var(--ag-cs-r-md, 6px) !important;
      font-size: 12.5px !important;
      font-weight: 450 !important;
      color: var(--secondary-foreground, #C4C4CE) !important;
      justify-content: center !important;
      overflow: visible !important;
    }

    [${FOOTER_ATTR}="1"] [${SETTINGS_ATTR}="1"] > span:not(:first-child) {
      flex-shrink: 0 !important;
      white-space: nowrap !important;
    }

    [${FOOTER_ATTR}="1"] [${SETTINGS_ATTR}="1"] .agy-sidebar-shortcut-hint {
      display: none !important;
    }

    [${FOOTER_ATTR}="1"][${COMPACT_ATTR}="1"] [${SETTINGS_ATTR}="1"] {
      width: 28px !important;
      min-width: 28px !important;
      padding: 0 !important;
      gap: 0 !important;
    }

    [${FOOTER_ATTR}="1"][${COMPACT_ATTR}="1"] [${SETTINGS_ATTR}="1"] > span:not(:first-child) {
      display: none !important;
    }

    [${FOOTER_ATTR}="1"] [${SETTINGS_ATTR}="1"]:hover {
      background-color: var(--_sv, rgba(255, 255, 255, 0.055)) !important;
      color: var(--foreground, #F2F2F5) !important;
    }

    /* Collapsed 52px sidebar mode */
    html[data-ag-cs-sidebar="on"][data-ag-cs-sidebar-collapsed="1"] [${FOOTER_ATTR}="1"],
    [${FOOTER_ATTR}="1"][${COLLAPSED_ATTR}="1"] {
      flex-direction: column !important;
      align-items: center !important;
      gap: 4px !important;
      padding: 6px 4px 0 4px !important;
      height: auto !important;
    }

    html[data-ag-cs-sidebar="on"][data-ag-cs-sidebar-collapsed="1"] [${FOOTER_ATTR}="1"] .ag-as-micro-wrap,
    [${FOOTER_ATTR}="1"][${COLLAPSED_ATTR}="1"] .ag-as-micro-wrap {
      flex-direction: column !important;
      align-items: center !important;
      height: auto !important;
      gap: 4px !important;
    }

    html[data-ag-cs-sidebar="on"][data-ag-cs-sidebar-collapsed="1"] [${FOOTER_ATTR}="1"] .ag-as-seg-label,
    html[data-ag-cs-sidebar="on"][data-ag-cs-sidebar-collapsed="1"] [${FOOTER_ATTR}="1"] .ag-as-sep,
    [${FOOTER_ATTR}="1"][${COLLAPSED_ATTR}="1"] .ag-as-seg-label,
    [${FOOTER_ATTR}="1"][${COLLAPSED_ATTR}="1"] .ag-as-sep {
      display: none !important;
    }

    html[data-ag-cs-sidebar="on"][data-ag-cs-sidebar-collapsed="1"] [${FOOTER_ATTR}="1"] .ag-as-seg-trigger,
    [${FOOTER_ATTR}="1"][${COLLAPSED_ATTR}="1"] .ag-as-seg-trigger {
      width: 40px !important;
      height: auto !important;
      min-height: 32px !important;
      padding: 3px 0 !important;
      justify-content: center !important;
      gap: 0 !important;
    }

    html[data-ag-cs-sidebar="on"][data-ag-cs-sidebar-collapsed="1"] [${FOOTER_ATTR}="1"] .ag-as-seg-quota,
    [${FOOTER_ATTR}="1"][${COLLAPSED_ATTR}="1"] .ag-as-seg-quota {
      flex-direction: column !important;
      align-items: center !important;
      justify-content: center !important;
      width: 100% !important;
      height: auto !important;
      min-height: 26px !important;
      padding: 0 !important;
      gap: 1px !important;
      font-size: 10.5px !important;
      line-height: 1.15 !important;
    }

    html[data-ag-cs-sidebar="on"][data-ag-cs-sidebar-collapsed="1"] [${FOOTER_ATTR}="1"] .ag-as-q-dot,
    [${FOOTER_ATTR}="1"][${COLLAPSED_ATTR}="1"] .ag-as-q-dot {
      display: none !important;
    }

    html[data-ag-cs-sidebar="on"][data-ag-cs-sidebar-collapsed="1"] [${FOOTER_ATTR}="1"] [${SETTINGS_ATTR}="1"],
    [${FOOTER_ATTR}="1"][${COLLAPSED_ATTR}="1"] [${SETTINGS_ATTR}="1"] {
      width: 36px !important;
      min-width: 36px !important;
      max-width: 36px !important;
      height: 36px !important;
      min-height: 36px !important;
      padding: 0 !important;
      gap: 0 !important;
      justify-content: center !important;
    }

    html[data-ag-cs-sidebar="on"][data-ag-cs-sidebar-collapsed="1"] [${FOOTER_ATTR}="1"] [${SETTINGS_ATTR}="1"] > span:not(:first-child),
    [${FOOTER_ATTR}="1"][${COLLAPSED_ATTR}="1"] [${SETTINGS_ATTR}="1"] > span:not(:first-child) {
      display: none !important;
    }

    /* Upward Popover Portal */
    #${POPOVER_ID} {
      position: fixed;
      z-index: 99999;
      display: flex;
      flex-direction: column;
      width: 380px;
      max-width: calc(100vw - 16px);
      background: var(--ag-cs-popover-bg, var(--popover, var(--card, #1B1D25)));
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid var(--ag-cs-border-2, var(--card-border, var(--border, rgba(218, 228, 255, 0.14))));
      border-radius: var(--ag-cs-r-lg, 10px);
      box-shadow: var(--_cx, var(--_gs, 0 14px 36px rgba(0, 0, 0, 0.48), 0 2px 8px rgba(0, 0, 0, 0.3)));
      padding: 6px;
      color: var(--foreground, #F2F2F5);
      font-family: var(--font-sans, 'Google Sans Flex', 'Google Sans', 'Inter', 'Segoe UI', system-ui, sans-serif);
      font-size: 12.5px;
      animation: agAsPopIn 130ms cubic-bezier(0.16, 1, 0.3, 1);
      transform-origin: bottom left;
      box-sizing: border-box;
    }

    @keyframes agAsPopIn {
      from { opacity: 0; transform: translateY(4px) scale(0.985); }
      to { opacity: 1; transform: translateY(0) scale(1); }
    }

    #${POPOVER_ID} * {
      box-sizing: border-box;
    }

    #${POPOVER_ID} .ag-as-pop-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-shrink: 0;
      gap: 8px;
      padding: 4px 14px 6px 10px;
      margin-bottom: 4px;
      border-bottom: 1px solid var(--border, rgba(218, 228, 255, 0.1));
    }

    #${POPOVER_ID} .ag-as-pop-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--foreground, #F2F2F5);
      white-space: nowrap;
    }

    @keyframes agAsSpin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    #${POPOVER_ID} .ag-as-icon-btn {
      appearance: none;
      border: 0 !important;
      background: transparent !important;
      background-color: transparent !important;
      box-shadow: none !important;
      outline: none;
      color: var(--muted-foreground, #8E91A1);
      width: 22px;
      height: 22px;
      border-radius: var(--ag-cs-r-sm, 4px);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      margin: 0;
      flex-shrink: 0;
      opacity: 0.68;
      transition: opacity 110ms ease, background-color 110ms ease, color 110ms ease;
    }

    #${POPOVER_ID} .ag-as-icon-btn:hover {
      opacity: 1;
      background-color: var(--_sv, rgba(255, 255, 255, 0.06)) !important;
      color: var(--foreground, #F2F2F5) !important;
    }

    #${POPOVER_ID} .ag-as-icon-btn:focus-visible {
      outline: 1.5px solid var(--primary, #669DF6);
      outline-offset: -1px;
    }

    #${POPOVER_ID} .ag-as-icon-btn.is-spinning svg {
      animation: agAsSpin 480ms linear infinite;
    }

    #${POPOVER_ID} .ag-as-head-actions {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      flex-shrink: 0;
    }

    #${POPOVER_ID} .ag-as-head-toggle {
      appearance: none;
      border: 0 !important;
      background: transparent !important;
      background-color: transparent !important;
      box-shadow: none !important;
      outline: none;
      color: var(--muted-foreground, #8E91A1);
      height: 22px;
      padding: 0 5px;
      margin: 0;
      border-radius: var(--ag-cs-r-sm, 4px);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 3px;
      cursor: pointer;
      flex-shrink: 0;
      font-family: var(--font-sans, 'Google Sans Flex', 'Google Sans', 'Inter', 'Segoe UI', system-ui, sans-serif);
      font-size: 11px;
      font-weight: 500;
      line-height: 1;
      opacity: 0.74;
      transition: opacity 110ms ease, background-color 110ms ease, color 110ms ease;
    }

    #${POPOVER_ID} .ag-as-head-toggle:hover:not(:disabled) {
      opacity: 1;
      background-color: var(--_sv, rgba(255, 255, 255, 0.06)) !important;
      color: var(--foreground, #F2F2F5) !important;
    }

    #${POPOVER_ID} .ag-as-head-toggle.is-active {
      opacity: 1;
      background-color: var(--_ss, rgba(255, 255, 255, 0.08)) !important;
      color: var(--foreground, #F2F2F5) !important;
    }

    #${POPOVER_ID} .ag-as-head-toggle:focus-visible {
      outline: 1.5px solid var(--primary, #669DF6);
      outline-offset: -1px;
    }

    #${POPOVER_ID} .ag-as-head-toggle:disabled {
      opacity: 0.35;
      cursor: default;
    }

    #${POPOVER_ID} .ag-as-live-btn {
      appearance: none;
      border: 0 !important;
      background: transparent !important;
      background-color: transparent !important;
      box-shadow: none !important;
      outline: none;
      color: var(--muted-foreground, #8E91A1);
      height: 22px;
      padding: 0 6px;
      margin: 0;
      border-radius: var(--ag-cs-r-sm, 4px);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      cursor: pointer;
      flex-shrink: 0;
      font-family: var(--font-sans, 'Google Sans Flex', 'Google Sans', 'Inter', 'Segoe UI', system-ui, sans-serif);
      font-size: 11px;
      font-weight: 500;
      line-height: 1;
      opacity: 0.78;
      transition: opacity 110ms ease, background-color 110ms ease, color 110ms ease;
    }

    #${POPOVER_ID} .ag-as-live-btn:hover:not(:disabled) {
      opacity: 1;
      background-color: var(--_sv, rgba(255, 255, 255, 0.06)) !important;
      color: var(--foreground, #F2F2F5) !important;
    }

    #${POPOVER_ID} .ag-as-live-btn:focus-visible {
      outline: 1.5px solid var(--primary, #669DF6);
      outline-offset: -1px;
    }

    #${POPOVER_ID} .ag-as-live-btn:disabled {
      cursor: progress;
      opacity: 0.85;
    }

    #${POPOVER_ID} .ag-as-live-btn.is-spinning svg {
      animation: agAsSpin 650ms linear infinite;
    }

    #${POPOVER_ID} .ag-as-table-head {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 54px 54px 46px;
      align-items: center;
      flex-shrink: 0;
      gap: 6px;
      padding: 2px 14px 4px 10px;
      font-family: var(--ag-cs-mono-stack, var(--font-mono, 'Google Sans Code', 'Cascadia Code', Consolas, ui-monospace, monospace));
      font-size: 10px;
      font-weight: 500;
      color: var(--muted-foreground, #8E91A1);
      opacity: 0.78;
      user-select: none;
    }

    #${POPOVER_ID} .ag-as-table-head.is-reorderable {
      grid-template-columns: 16px minmax(0, 1fr) 54px 54px 66px;
      padding: 2px 14px 4px 8px;
    }

    #${POPOVER_ID} .ag-as-table-head-num {
      text-align: right;
    }

    #${POPOVER_ID} .ag-as-list {
      display: flex;
      flex-direction: column;
      flex: 0 1 auto;
      min-height: 0;
      gap: 2px;
      max-height: 270px;
      overflow-y: auto;
      padding-right: 10px;
      scrollbar-gutter: stable;
    }

    #${POPOVER_ID} .ag-as-list::-webkit-scrollbar {
      width: 4px;
    }

    #${POPOVER_ID} .ag-as-list::-webkit-scrollbar-track {
      background: transparent;
    }

    #${POPOVER_ID} .ag-as-list::-webkit-scrollbar-thumb {
      background: var(--border, rgba(218, 228, 255, 0.14));
      border-radius: 999px;
    }

    #${POPOVER_ID} .ag-as-row {
      position: relative;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 54px 54px 46px;
      align-items: center;
      gap: 6px;
      border-radius: var(--ag-cs-r-md, 6px);
      padding: 6px 4px 6px 10px;
      transition: background-color 110ms ease, opacity 110ms ease;
    }

    #${POPOVER_ID} .ag-as-row.is-reorderable {
      grid-template-columns: 16px minmax(0, 1fr) 54px 54px 66px;
      padding: 6px 4px 6px 8px;
    }

    #${POPOVER_ID} .ag-as-row.is-hidden-row {
      opacity: 0.62;
    }

    #${POPOVER_ID} .ag-as-row.is-hidden-row:hover {
      opacity: 1;
    }

    #${POPOVER_ID} .ag-as-drag-spacer {
      width: 16px;
      height: 22px;
      flex-shrink: 0;
    }

    #${POPOVER_ID} .ag-as-row.is-active {
      background: var(--_ss, rgba(255, 255, 255, 0.074));
    }

    #${POPOVER_ID} .ag-as-row.is-active::before {
      content: '';
      position: absolute;
      left: 0;
      top: 6px;
      bottom: 6px;
      width: 2.5px;
      border-radius: 2px;
      background: var(--primary, #669DF6);
    }

    #${POPOVER_ID} .ag-as-row:not(.is-disabled):not(.is-active):hover {
      background: var(--_sv, rgba(255, 255, 255, 0.055));
    }

    #${POPOVER_ID} .ag-as-row.is-disabled {
      opacity: 0.48;
    }

    #${POPOVER_ID}.is-dragging-list {
      user-select: none;
      cursor: grabbing;
    }

    #${POPOVER_ID}.is-dragging-list .ag-as-row:not(.is-active):hover {
      background: transparent;
    }

    #${POPOVER_ID}.is-dragging-list .ag-as-drag-handle,
    #${POPOVER_ID}.is-dragging-list .ag-as-row-main {
      cursor: grabbing !important;
    }

    #${POPOVER_ID}.is-dragging-list .ag-as-move-group {
      opacity: 0 !important;
      pointer-events: none;
    }

    #${POPOVER_ID} .ag-as-row.is-dragging {
      opacity: 0.42;
      background: var(--_sv, rgba(255, 255, 255, 0.055));
    }

    #${POPOVER_ID} .ag-as-row.is-drop-before::after,
    #${POPOVER_ID} .ag-as-row.is-drop-after::after {
      content: '';
      position: absolute;
      left: 6px;
      right: 6px;
      height: 2px;
      border-radius: 999px;
      background: var(--primary, #669DF6);
      pointer-events: none;
      z-index: 2;
    }

    #${POPOVER_ID} .ag-as-row.is-drop-before::after {
      top: -1px;
    }

    #${POPOVER_ID} .ag-as-row.is-drop-after::after {
      bottom: -1px;
    }

    #${POPOVER_ID} .ag-as-drag-handle {
      appearance: none;
      border: 0 !important;
      background: transparent !important;
      background-color: transparent !important;
      box-shadow: none !important;
      outline: none;
      color: var(--muted-foreground, #8E91A1);
      width: 16px;
      height: 22px;
      padding: 0;
      margin: 0;
      border-radius: var(--ag-cs-r-sm, 4px);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: grab;
      flex-shrink: 0;
      opacity: 0.34;
      touch-action: none;
      transition: opacity 110ms ease, background-color 110ms ease, color 110ms ease;
    }

    #${POPOVER_ID} .ag-as-row:hover .ag-as-drag-handle,
    #${POPOVER_ID} .ag-as-row:focus-within .ag-as-drag-handle,
    #${POPOVER_ID} .ag-as-drag-handle:focus-visible {
      opacity: 0.85;
    }

    #${POPOVER_ID} .ag-as-drag-handle:hover:not(:disabled) {
      opacity: 1 !important;
      background-color: var(--_sv, rgba(255, 255, 255, 0.06)) !important;
      color: var(--foreground, #F2F2F5) !important;
    }

    #${POPOVER_ID} .ag-as-drag-handle:focus-visible {
      outline: 1.5px solid var(--primary, #669DF6);
      outline-offset: -1px;
      opacity: 1 !important;
    }

    #${POPOVER_ID} .ag-as-drag-handle:disabled {
      opacity: 0.16;
      cursor: default;
      pointer-events: none;
    }

    #${POPOVER_ID} .ag-as-row .ag-as-row-main,
    #${POPOVER_ID} .ag-as-row .ag-as-row-main:hover,
    #${POPOVER_ID} .ag-as-row .ag-as-row-main:focus,
    #${POPOVER_ID} .ag-as-row .ag-as-row-main:active {
      grid-column: 1 / 4;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 54px 54px;
      align-items: center;
      gap: 6px;
      min-width: 0;
      padding: 0;
      border: 0 !important;
      background: transparent !important;
      background-color: transparent !important;
      box-shadow: none !important;
      border-radius: var(--ag-cs-r-sm, 4px);
      cursor: pointer;
      outline: none;
      color: var(--secondary-foreground, #C4C4CE);
      user-select: none;
    }

    #${POPOVER_ID} .ag-as-row.is-reorderable .ag-as-row-main,
    #${POPOVER_ID} .ag-as-row.is-reorderable .ag-as-row-main:hover,
    #${POPOVER_ID} .ag-as-row.is-reorderable .ag-as-row-main:focus,
    #${POPOVER_ID} .ag-as-row.is-reorderable .ag-as-row-main:active {
      grid-column: 2 / 5;
    }

    #${POPOVER_ID} .ag-as-row.is-active .ag-as-row-main {
      color: var(--foreground, #F2F2F5);
    }

    #${POPOVER_ID} .ag-as-row.is-disabled .ag-as-row-main {
      cursor: not-allowed;
    }

    #${POPOVER_ID} .ag-as-row-main:focus-visible {
      outline: 1.5px solid var(--primary, #669DF6);
      outline-offset: 2px;
    }

    #${POPOVER_ID} .ag-as-cell-name {
      display: flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
    }

    #${POPOVER_ID} .ag-as-row-label {
      font-size: 12.5px;
      font-weight: 500;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }

    #${POPOVER_ID} .ag-as-tier-badge {
      font-size: 9.5px;
      font-weight: 600;
      letter-spacing: 0.03em;
      padding: 1px 4px;
      border-radius: var(--ag-cs-r-sm, 4px);
      background: var(--_sv, rgba(255, 255, 255, 0.06));
      color: var(--muted-foreground, #8E91A1);
      flex-shrink: 0;
      line-height: 1.2;
    }

    #${POPOVER_ID} .ag-as-cell-q {
      text-align: right;
      font-family: var(--ag-cs-mono-stack, var(--font-mono, 'Google Sans Code', 'Cascadia Code', Consolas, ui-monospace, monospace));
      font-variant-numeric: tabular-nums;
      line-height: 1.25;
      min-width: 0;
    }

    #${POPOVER_ID} .ag-as-cell-pct {
      font-size: 11.5px;
      font-weight: 600;
      color: var(--secondary-foreground, #C4C4CE);
      white-space: nowrap;
    }

    #${POPOVER_ID} .ag-as-row.is-active .ag-as-cell-pct {
      color: var(--foreground, #F2F2F5);
    }

    #${POPOVER_ID} .ag-as-cell-reset {
      font-size: 10px;
      font-weight: 400;
      color: var(--muted-foreground, #8E91A1);
      white-space: nowrap;
      margin-top: 1px;
    }

    #${POPOVER_ID} .ag-as-label-input {
      width: 100%;
      min-width: 0;
      height: 22px;
      padding: 0 6px;
      border-radius: var(--ag-cs-r-sm, 4px);
      border: 1px solid var(--primary, #669DF6);
      background: var(--sidebar, #121318);
      color: var(--foreground, #F2F2F5);
      font-family: inherit;
      font-size: 12px;
      font-weight: 500;
      outline: none;
      user-select: text;
    }

    #${POPOVER_ID} .ag-as-row-actions {
      display: inline-flex;
      align-items: center;
      justify-content: flex-end;
      gap: 2px;
      justify-self: end;
      flex-shrink: 0;
    }

    #${POPOVER_ID} .ag-as-move-group {
      display: inline-flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 0;
      width: 18px;
      height: 22px;
      flex-shrink: 0;
      opacity: 0;
      transition: opacity 110ms ease;
    }

    #${POPOVER_ID} .ag-as-row:hover .ag-as-move-group,
    #${POPOVER_ID} .ag-as-row:focus-within .ag-as-move-group {
      opacity: 0.9;
    }

    #${POPOVER_ID} .ag-as-move-btn {
      appearance: none;
      border: 0 !important;
      background: transparent !important;
      background-color: transparent !important;
      box-shadow: none !important;
      outline: none;
      color: var(--muted-foreground, #8E91A1);
      width: 16px;
      height: 11px;
      padding: 0;
      margin: 0;
      border-radius: 3px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      flex-shrink: 0;
      transition: background-color 110ms ease, color 110ms ease, opacity 110ms ease;
    }

    #${POPOVER_ID} .ag-as-move-btn:hover:not(:disabled) {
      background-color: var(--_ss, rgba(255, 255, 255, 0.08)) !important;
      color: var(--foreground, #F2F2F5) !important;
    }

    #${POPOVER_ID} .ag-as-move-btn:focus-visible {
      outline: 1.5px solid var(--primary, #669DF6);
      outline-offset: -1px;
    }

    #${POPOVER_ID} .ag-as-move-btn:disabled {
      opacity: 0.22;
      cursor: default;
    }

    #${POPOVER_ID} .ag-as-hide-btn {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--muted-foreground, #8E91A1);
      width: 22px;
      height: 22px;
      border-radius: var(--ag-cs-r-sm, 4px);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      flex-shrink: 0;
      opacity: 0.45;
      transition: opacity 110ms ease, background-color 110ms ease, color 110ms ease;
    }

    #${POPOVER_ID} .ag-as-hide-btn:focus-visible {
      outline: 1.5px solid var(--primary, #669DF6);
      outline-offset: -1px;
    }

    #${POPOVER_ID} .ag-as-row:hover .ag-as-hide-btn,
    #${POPOVER_ID} .ag-as-row:focus-within .ag-as-hide-btn,
    #${POPOVER_ID} .ag-as-hide-btn:focus-visible,
    #${POPOVER_ID} .ag-as-hide-btn.is-unhide {
      opacity: 0.85;
    }

    #${POPOVER_ID} .ag-as-hide-btn:hover:not(:disabled) {
      opacity: 1 !important;
      background: var(--_ss, rgba(255, 255, 255, 0.08));
      color: var(--foreground, #F2F2F5);
    }

    #${POPOVER_ID} .ag-as-hide-btn:disabled {
      opacity: 0.2;
      cursor: default;
    }

    #${POPOVER_ID} .ag-as-hidden-sep {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-top: 6px;
      padding: 6px 4px 3px 10px;
      border-top: 1px solid var(--border, rgba(218, 228, 255, 0.1));
      font-size: 10.5px;
      font-weight: 500;
      color: var(--muted-foreground, #8E91A1);
      user-select: none;
    }

    #${POPOVER_ID} .ag-as-empty-link {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--primary, #669DF6);
      font-family: inherit;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      padding: 3px 6px;
      margin-top: 4px;
      border-radius: var(--ag-cs-r-sm, 4px);
      transition: background-color 110ms ease;
    }

    #${POPOVER_ID} .ag-as-empty-link:hover {
      background: var(--_sv, rgba(255, 255, 255, 0.06));
    }

    #${POPOVER_ID} .ag-as-edit-btn {
      appearance: none;
      border: 0;
      background: transparent;
      color: var(--muted-foreground, #8E91A1);
      width: 22px;
      height: 22px;
      border-radius: var(--ag-cs-r-sm, 4px);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      padding: 0;
      justify-self: end;
      flex-shrink: 0;
      opacity: 0.45;
      transition: opacity 110ms ease, background-color 110ms ease, color 110ms ease;
    }

    #${POPOVER_ID} .ag-as-edit-btn:focus-visible {
      outline: 1.5px solid var(--primary, #669DF6);
      outline-offset: -1px;
    }

    #${POPOVER_ID} .ag-as-row:hover .ag-as-edit-btn,
    #${POPOVER_ID} .ag-as-row:focus-within .ag-as-edit-btn,
    #${POPOVER_ID} .ag-as-edit-btn:focus-visible {
      opacity: 0.9;
    }

    #${POPOVER_ID} .ag-as-edit-btn:hover {
      opacity: 1 !important;
      background: var(--_ss, rgba(255, 255, 255, 0.08));
      color: var(--foreground, #F2F2F5);
    }

    #${POPOVER_ID} .ag-as-empty {
      padding: 14px 8px;
      text-align: center;
      font-size: 12px;
      color: var(--muted-foreground, #8E91A1);
    }

    /* Compact Feedback Toast */
    #${TOAST_ID} {
      position: fixed;
      z-index: 100000;
      left: 12px;
      bottom: 48px;
      max-width: 280px;
      background: var(--ag-cs-popover-bg, var(--popover, var(--card, #1B1D25)));
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid var(--ag-cs-border-2, var(--card-border, var(--border, rgba(218, 228, 255, 0.14))));
      border-radius: var(--ag-cs-r-md, 6px);
      box-shadow: var(--_cx, var(--_gs, 0 10px 28px rgba(0, 0, 0, 0.42)));
      padding: 7px 11px;
      color: var(--foreground, #F2F2F5);
      font-family: var(--font-sans, 'Google Sans Flex', 'Google Sans', 'Inter', 'Segoe UI', system-ui, sans-serif);
      font-size: 12px;
      line-height: 1.35;
      display: flex;
      align-items: center;
      gap: 7px;
      pointer-events: none;
      animation: agAsPopIn 130ms cubic-bezier(0.16, 1, 0.3, 1);
    }

    #${TOAST_ID}[data-tone="error"] {
      border-color: var(--error, #E5534B);
      color: var(--error, #E5534B);
    }

    #${TOAST_ID} .ag-as-toast-dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--primary, var(--foreground, #669DF6));
      flex-shrink: 0;
    }

    #${TOAST_ID}[data-tone="error"] .ag-as-toast-dot {
      background: var(--error, #E5534B);
    }
  `;

  function ensureStyle() {
    if (destroyed) return;
    const existing = document.getElementById(STYLE_ID);
    if (existing) {
      if (existing.textContent !== CSS_TEXT) existing.textContent = CSS_TEXT;
      styleEl = existing;
      return;
    }
    const s = createEl('style', '', { id: STYLE_ID });
    s.textContent = CSS_TEXT;
    (document.head || document.documentElement).appendChild(s);
    styleEl = s;
  }

  // =========================================================================
  // TOAST FEEDBACK
  // =========================================================================
  function showToast(message, tone, durationMs) {
    if (destroyed) return;
    clearTimeout(toastTimer);
    state.toast = { message, tone: tone || 'info' };
    renderToast();
    if (durationMs !== 0) {
      toastTimer = setTimeout(() => {
        state.toast = null;
        renderToast();
      }, durationMs || 3200);
    }
  }

  function renderToast() {
    if (destroyed || !state.toast) {
      if (toastEl && toastEl.parentNode) toastEl.parentNode.removeChild(toastEl);
      toastEl = null;
      return;
    }
    if (!toastEl) {
      toastEl = createEl('div', '', { id: TOAST_ID, role: 'status', 'aria-live': 'polite' });
      const dot = createEl('span', 'ag-as-toast-dot');
      const txt = createEl('span', 'ag-as-toast-text');
      toastEl.appendChild(dot);
      toastEl.appendChild(txt);
      (document.body || document.documentElement).appendChild(toastEl);
    }
    toastEl.setAttribute('data-tone', state.toast.tone || 'info');
    const txtEl = toastEl.querySelector('.ag-as-toast-text');
    if (txtEl) txtEl.textContent = state.toast.message;
  }

  // =========================================================================
  // SIDEBAR & SETTINGS DISCOVERY + MOUNTING
  // =========================================================================
  function findSidebarRoot() {
    return (
      document.querySelector('div[role="navigation"][aria-label="Sidebar"]') ||
      document.querySelector('[data-testid="sidebar-split"] > div:first-child') ||
      null
    );
  }

  function isSettingsButtonCandidate(btn) {
    if (!btn || btn.getAttribute(OWNED_ATTR) === '1' || btn.closest(`[${OWNED_ATTR}="1"]`)) return false;
    const role = btn.getAttribute('role');
    if (role === 'menuitem' || role === 'tab') return false;
    const tid = btn.getAttribute('data-testid') || '';
    if (tid === 'settings-button' || tid === 'open-settings-button') return true;
    if (btn.querySelector('svg.lucide-settings, .ag-icon-settings-gear')) return true;
    const lbl = (btn.getAttribute('aria-label') || btn.getAttribute('title') || btn.textContent || '').trim();
    return /^(?:open\s+)?settings$|^ayarlar$|^(?:打开)?设置$|^設定$/i.test(lbl);
  }

  function findSettingsButton() {
    const sidebar = findSidebarRoot();
    if (!sidebar) return null;
    const direct =
      sidebar.querySelector('button[data-testid="settings-button"]') ||
      sidebar.querySelector('button[data-testid="open-settings-button"]');
    if (direct && isSettingsButtonCandidate(direct)) return direct;
    const allBtns = sidebar.querySelectorAll('button');
    for (let i = allBtns.length - 1; i >= 0; i--) {
      if (isSettingsButtonCandidate(allBtns[i])) return allBtns[i];
    }
    return null;
  }

  function isSidebarCollapsed() {
    const html = document.documentElement;
    if (
      html.getAttribute('data-ag-cs-sidebar') === 'on' &&
      html.getAttribute('data-ag-cs-sidebar-collapsed') === '1'
    ) {
      return true;
    }
    const sidebar = findSidebarRoot();
    if (sidebar) {
      const rect = sidebar.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.width <= 72) return true;
    }
    if (footerContainer) {
      const rect = footerContainer.getBoundingClientRect();
      if (rect && rect.width > 0 && rect.width <= 72) return true;
    }
    return false;
  }

  function syncCollapsedState() {
    if (!footerContainer) return;
    const collapsed = isSidebarCollapsed();
    if (collapsed) {
      footerContainer.setAttribute(COLLAPSED_ATTR, '1');
      footerContainer.removeAttribute(COMPACT_ATTR);
    } else {
      footerContainer.removeAttribute(COLLAPSED_ATTR);
      const sidebar = findSidebarRoot();
      const sbW = sidebar ? sidebar.getBoundingClientRect().width : 0;
      const ftW = footerContainer.getBoundingClientRect().width || 0;
      const effW = sbW > 0 ? sbW : ftW;
      if (effW > 72 && effW < 296) {
        footerContainer.setAttribute(COMPACT_ATTR, '1');
      } else {
        footerContainer.removeAttribute(COMPACT_ATTR);
      }
    }
    if (state.popoverOpen) positionPopover();
  }

  function unmountFooter() {
    if (fallbackWrap && settingsBtn && fallbackOrigParent) {
      try {
        if (fallbackOrigNext && fallbackOrigNext.parentNode === fallbackOrigParent) {
          fallbackOrigParent.insertBefore(settingsBtn, fallbackOrigNext);
        } else {
          fallbackOrigParent.appendChild(settingsBtn);
        }
      } catch {
        // ignore if React already removed parent
      }
      if (fallbackWrap.parentNode) fallbackWrap.parentNode.removeChild(fallbackWrap);
    }
    for (const el of [triggerBtn, sep2]) {
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }
    if (footerContainer) {
      footerContainer.removeAttribute(FOOTER_ATTR);
      footerContainer.removeAttribute(COLLAPSED_ATTR);
      footerContainer.removeAttribute(COMPACT_ATTR);
    }
    if (settingsBtn) {
      settingsBtn.removeAttribute(SETTINGS_ATTR);
    }
    footerContainer = null;
    settingsBtn = null;
    triggerBtn = null;
    labelSlot = null;
    labelTextEl = null;
    tierBadgeEl = null;
    quotaSlot = null;
    sep2 = null;
    fallbackWrap = null;
    fallbackOrigParent = null;
    fallbackOrigNext = null;
  }

  function updateFooterContent() {
    if (!triggerBtn || !labelSlot || !quotaSlot || !labelTextEl) return;
    const active = getActiveAccount();
    const label = getDisplayLabel(active);
    const tierText = formatTier(active?.tier);
    const eff = getEffectiveQuota(active);
    const q5hRaw = eff.quota5h;
    const qWeekRaw = eff.quotaWeekly;
    const q5h = formatQuotaPct(q5hRaw);
    const qWeek = formatQuotaPct(qWeekRaw);

    labelTextEl.textContent = label;
    if (tierBadgeEl) {
      if (tierText) {
        tierBadgeEl.textContent = tierText;
        tierBadgeEl.hidden = false;
        tierBadgeEl.setAttribute('data-tier', tierText);
      } else {
        tierBadgeEl.textContent = '';
        tierBadgeEl.hidden = true;
        tierBadgeEl.removeAttribute('data-tier');
      }
    }
    quotaSlot.textContent = '';
    appendQuotaPairNodes(quotaSlot, q5hRaw, qWeekRaw);

    const labelWithTier = tierText ? `${label} (${tierText})` : label;
    triggerBtn.setAttribute('title', `${labelWithTier} · 5h ${q5h} · 7d ${qWeek}`);
    triggerBtn.setAttribute('aria-label', `Aktif hesap: ${labelWithTier} · 5h ${q5h}, 7d ${qWeek}`);
    triggerBtn.setAttribute('aria-expanded', state.popoverOpen ? 'true' : 'false');
  }

  function mountFooter() {
    if (destroyed) return;
    ensureStyle();

    const targetSettings = findSettingsButton();
    if (!targetSettings || !targetSettings.parentElement) return;

    const alreadyValid =
      settingsBtn === targetSettings &&
      footerContainer &&
      footerContainer.isConnected &&
      footerContainer.getAttribute(FOOTER_ATTR) === '1' &&
      settingsBtn.getAttribute(SETTINGS_ATTR) === '1' &&
      triggerBtn &&
      triggerBtn.isConnected &&
      labelSlot &&
      labelSlot.isConnected &&
      labelTextEl &&
      labelTextEl.isConnected &&
      tierBadgeEl &&
      tierBadgeEl.isConnected &&
      quotaSlot &&
      quotaSlot.isConnected &&
      targetSettings.isConnected;

    if (alreadyValid) {
      syncCollapsedState();
      updateFooterContent();
      return;
    }

    unmountFooter();

    settingsBtn = targetSettings;
    const parent = targetSettings.parentElement;
    const nonOwnedChildren = Array.from(parent.children).filter(
      (c) => c.getAttribute(OWNED_ATTR) !== '1'
    );

    triggerBtn = createEl('button', 'ag-as-seg ag-as-seg-trigger', {
      type: 'button',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
    });
    labelSlot = createEl('span', 'ag-as-seg-label');
    labelTextEl = createEl('span', 'ag-as-label-text');
    tierBadgeEl = createEl('span', 'ag-as-tier-badge ag-as-footer-tier');
    tierBadgeEl.hidden = true;
    labelSlot.appendChild(labelTextEl);
    labelSlot.appendChild(tierBadgeEl);
    quotaSlot = createEl('span', 'ag-as-seg-quota');

    triggerBtn.appendChild(labelSlot);
    triggerBtn.appendChild(quotaSlot);

    sep2 = createEl('span', 'ag-as-sep', { 'aria-hidden': 'true' });

    triggerBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      togglePopover();
    });

    settingsBtn.setAttribute(SETTINGS_ATTR, '1');

    if (nonOwnedChildren.length <= 1) {
      // Safe inline sibling injection: native Settings button stays in its React parent
      footerContainer = parent;
      footerContainer.setAttribute(FOOTER_ATTR, '1');
      footerContainer.insertBefore(triggerBtn, settingsBtn);
      footerContainer.insertBefore(sep2, settingsBtn);
    } else {
      // Fallback wrapper if parent holds additional native buttons
      fallbackOrigParent = parent;
      fallbackOrigNext = settingsBtn.nextSibling;
      fallbackWrap = createEl('div', 'ag-as-micro-wrap');
      footerContainer = createEl('div', '');
      markOwned(footerContainer);
      footerContainer.setAttribute(FOOTER_ATTR, '1');
      parent.insertBefore(footerContainer, settingsBtn);
      footerContainer.appendChild(fallbackWrap);
      fallbackWrap.appendChild(triggerBtn);
      fallbackWrap.appendChild(sep2);
      fallbackWrap.appendChild(settingsBtn);
    }

    observeSidebarSize();
    syncCollapsedState();
    updateFooterContent();
  }

  function scheduleMount() {
    if (destroyed || mountRaf) return;
    mountRaf = requestAnimationFrame(() => {
      mountRaf = 0;
      if (!destroyed) {
        mountFooter();
        syncFromPulseShadowDom();
      }
    });
  }

  function observeSidebarSize() {
    if (sidebarResizeObs) {
      sidebarResizeObs.disconnect();
      sidebarResizeObs = null;
    }
    const sidebar = findSidebarRoot();
    if (!sidebar || typeof ResizeObserver !== 'function') return;
    sidebarResizeObs = new ResizeObserver(() => {
      if (!destroyed) syncCollapsedState();
    });
    sidebarResizeObs.observe(sidebar);
  }

  // =========================================================================
  // POPOVER PORTAL & ACTIONS
  // =========================================================================
  function positionPopover() {
    if (!popoverEl) return;
    const collapsed = isSidebarCollapsed();
    const anchor = (collapsed ? triggerBtn : footerContainer || triggerBtn) || settingsBtn;
    if (!anchor || !anchor.getBoundingClientRect) return;
    const rect = anchor.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return;
    const margin = 8;
    const popWidth = Math.min(380, Math.max(160, window.innerWidth - margin * 2));

    if (collapsed) {
      const desiredLeft = rect.right + 8;
      const left = Math.max(margin, Math.min(window.innerWidth - popWidth - margin, desiredLeft));
      const bottom = Math.max(margin, Math.min(window.innerHeight - 120, window.innerHeight - rect.bottom));
      popoverEl.style.left = `${Math.round(left)}px`;
      popoverEl.style.bottom = `${Math.round(bottom)}px`;
      popoverEl.style.maxHeight = `${Math.max(120, Math.round(window.innerHeight - bottom - margin))}px`;
    } else {
      const desiredLeft = rect.left;
      const left = Math.max(margin, Math.min(window.innerWidth - popWidth - margin, desiredLeft));
      const bottom = Math.max(margin, Math.min(window.innerHeight - 120, window.innerHeight - rect.top + 6));
      popoverEl.style.left = `${Math.round(left)}px`;
      popoverEl.style.bottom = `${Math.round(bottom)}px`;
      popoverEl.style.maxHeight = `${Math.max(120, Math.round(window.innerHeight - bottom - margin))}px`;
    }
  }

  function closePopover() {
    cancelDrag({ skipDeferred: true });
    if (!state.popoverOpen) return;
    state.popoverOpen = false;
    state.showHidden = false;
    state.editingAccountId = null;
    state.editingDraft = '';
    state.editingSessionId += 1;
    if (popoverEl && popoverEl.parentNode) {
      popoverEl.parentNode.removeChild(popoverEl);
    }
    popoverEl = null;
    updateFooterContent();
  }

  function openPopover() {
    if (destroyed) return;
    state.popoverOpen = true;
    renderPopover();
    updateFooterContent();
    refreshAccounts({ silent: true });
  }

  function togglePopover() {
    if (state.popoverOpen) closePopover();
    else openPopover();
  }

  async function refreshAccounts(opts) {
    try {
      const res = await rpcCall('list-accounts', {});
      if (destroyed) return;
      if (res && res.ok) {
        if (isDragActive()) {
          deferredPushUpdate = res;
          return;
        }
        if (reorderInFlight) {
          return;
        }
        const nextActiveId = res.activeId || null;
        if (state.activeId && nextActiveId && nextActiveId !== state.activeId) {
          state.liveQuota = null;
        }
        state.accounts = Array.isArray(res.accounts) ? res.accounts : [];
        state.activeId = nextActiveId;
        syncOrderMetaFromResponse(res);
        if (!state.accounts.some((a) => a.hidden)) state.showHidden = false;
        state.loading = false;
        syncFromPulseShadowDom();
        updateFooterContent();
        if (state.popoverOpen && !state.editingAccountId) renderPopover();
      } else if (!opts?.silent) {
        showToast(res?.error || 'Hesaplar yüklenemedi', 'error');
      }
    } catch (err) {
      if (destroyed) return;
      state.loading = false;
      updateFooterContent();
      if (!opts?.silent) {
        showToast(err?.message || 'Hesaplar yüklenemedi', 'error');
      }
    }
  }

  async function handleRefreshCache() {
    if (destroyed || state.isRefreshing) return;
    state.isRefreshing = true;
    try {
      const res = await rpcCall('refresh-cache', {});
      if (destroyed) return;
      if (res && res.ok && Array.isArray(res.accounts)) {
        if (isDragActive()) {
          deferredPushUpdate = res;
          showToast('Kota önbelleği yenilendi', 'info', 2000);
          return;
        }
        const nextActiveId = res.activeId || state.activeId;
        if (state.activeId && nextActiveId && nextActiveId !== state.activeId) {
          state.liveQuota = null;
        }
        if (!reorderInFlight) {
          state.accounts = res.accounts;
          syncOrderMetaFromResponse(res);
        }
        state.activeId = nextActiveId;
        if (!state.accounts.some((a) => a.hidden)) state.showHidden = false;
        state.loading = false;
        syncFromPulseShadowDom();
        updateFooterContent();
        if (state.popoverOpen && !state.editingAccountId) renderPopover();
        showToast('Kota önbelleği yenilendi', 'info', 2000);
      } else {
        await refreshAccounts({ silent: true });
      }
    } catch {
      if (!destroyed) await refreshAccounts({ silent: true });
    } finally {
      state.isRefreshing = false;
      if (!destroyed && popoverEl) {
        const btn = popoverEl.querySelector('.ag-as-icon-btn');
        if (btn) setTimeout(() => btn.classList.remove('is-spinning'), 200);
      }
    }
  }

  async function handleRefreshLive() {
    if (destroyed || state.isLiveRefreshing || state.isSwitching) return;
    state.isLiveRefreshing = true;
    if (state.popoverOpen && !state.editingAccountId && !isDragActive()) renderPopover();
    showToast('Canlı kotalar yenileniyor...', 'info', 0);
    try {
      const res = await rpcCall('refresh-live', {});
      if (destroyed) return;
      if (res && Array.isArray(res.accounts)) {
        if (isDragActive()) {
          deferredPushUpdate = res;
        } else {
          const nextActiveId = res.activeId || state.activeId;
          if (!reorderInFlight) {
            state.accounts = res.accounts;
            syncOrderMetaFromResponse(res);
          }
          state.activeId = nextActiveId;
          if (!state.accounts.some((a) => a.hidden)) state.showHidden = false;
          state.liveQuota = null;
          state.loading = false;
          syncFromPulseShadowDom();
          updateFooterContent();
          if (state.popoverOpen && !state.editingAccountId) renderPopover();
        }
      }
      if (res && res.ok) {
        const count = Number(res.refreshedCount) || 0;
        const cached = Number(res.cachedCount) || 0;
        const failed = Number(res.failedCount) || 0;
        const msg =
          failed > 0
            ? `Canlı yenilendi: ${count} başarılı, ${failed} başarısız`
            : count > 0
              ? `${count} hesabın kotası canlı yenilendi`
              : cached > 0
                ? 'Kotalar zaten güncel (<1 dk)'
                : 'Canlı kotalar güncel';
        showToast(msg, 'info', 2600);
      } else {
        showToast(res?.error || 'Canlı kota yenilenemedi', 'error', 3600);
      }
    } catch (err) {
      if (!destroyed) {
        showToast(err?.message || 'Canlı kota yenileme hatası', 'error', 3600);
      }
    } finally {
      state.isLiveRefreshing = false;
      if (!destroyed && state.popoverOpen && !state.editingAccountId && !isDragActive()) {
        renderPopover();
      }
    }
  }

  async function commitLabelEdit(accountId, rawValue, sessionId) {
    if (state.editingAccountId !== accountId) return;
    if (typeof sessionId === 'number' && state.editingSessionId !== sessionId) return;
    const trimmed = String(rawValue || '').trim().slice(0, 40);
    state.editingAccountId = null;
    state.editingDraft = '';
    state.editingSessionId += 1;
    renderPopover();

    try {
      const res = await rpcCall('set-label', { accountId, label: trimmed });
      if (destroyed) return;
      if (res && res.ok) {
        if (Array.isArray(res.accounts) && !reorderInFlight && !isDragActive()) {
          state.accounts = res.accounts;
          syncOrderMetaFromResponse(res);
        } else if (Array.isArray(res.accounts)) {
          const updated = res.accounts.find((a) => a.id === accountId);
          if (updated) {
            state.accounts = state.accounts.map((a) => (a.id === accountId ? { ...a, label: updated.label, hasCustomLabel: updated.hasCustomLabel } : a));
          }
        }
        if (res.activeId) state.activeId = res.activeId;
        updateFooterContent();
        if (state.popoverOpen && !state.editingAccountId && !isDragActive()) renderPopover();
      } else {
        showToast(res?.error || 'Etiket kaydedilemedi', 'error');
      }
    } catch (err) {
      if (!destroyed) showToast(err?.message || 'Etiket kaydedilemedi', 'error');
    }
  }

  function cancelLabelEdit() {
    if (!state.editingAccountId) return;
    state.editingAccountId = null;
    state.editingDraft = '';
    state.editingSessionId += 1;
    if (state.popoverOpen) renderPopover();
  }

  async function handleSwitchAccount(acc) {
    if (!acc || acc.disabled || state.isSwitching) return;
    if (isAccountActive(acc)) {
      closePopover();
      return;
    }

    state.isSwitching = true;
    state.switchingTargetId = acc.id;
    closePopover();
    showToast('Kimlik bilgileri yazılıyor...', 'info', 0);

    try {
      const res = await rpcCall('switch-account', {
        accountId: acc.id,
        launchOnSwitch: true,
      });
      if (destroyed) return;

      if (res && res.ok) {
        if (Array.isArray(res.accounts)) {
          state.accounts = res.accounts;
          syncOrderMetaFromResponse(res);
        }
        if (res.switchedId && res.switchedId !== state.activeId) {
          state.liveQuota = null;
          state.activeId = res.switchedId;
        } else if (res.activeId) {
          state.activeId = res.activeId;
        }
        showToast(
          res.message || 'Antigravity yeniden başlatılıyor...',
          'info',
          4200
        );
        if (!res.restarted) {
          await refreshAccounts({ silent: true });
        }
      } else {
        showToast(res?.error || 'Hesap değiştirilemedi', 'error', 4500);
      }
    } catch (err) {
      if (!destroyed) {
        showToast(err?.message || 'Hesap değiştirme hatası', 'error', 4500);
      }
    } finally {
      state.isSwitching = false;
      state.switchingTargetId = null;
      if (!destroyed) {
        updateFooterContent();
        if (state.popoverOpen && !state.editingAccountId) renderPopover();
      }
    }
  }

  async function handleToggleHidden(accountId, nextHidden) {
    if (destroyed || state.isSwitching || state.editingAccountId) {
      return { ok: false, error: 'İşlem şu an yapılamıyor' };
    }
    const targetAcc = state.accounts.find((a) => a.id === accountId);
    if (!targetAcc) return { ok: false, error: 'Hesap bulunamadı' };
    const desired = Boolean(nextHidden);
    const prevHidden = Boolean(targetAcc.hidden);
    if (prevHidden === desired) return { ok: true, unchanged: true };

    cancelDrag({ skipDeferred: true });
    const displayLabel = getDisplayLabel(targetAcc);
    const prevShowHidden = state.showHidden;

    state.accounts = state.accounts.map((a) => (a.id === accountId ? { ...a, hidden: desired } : a));
    if (!desired && !state.accounts.some((a) => a.hidden)) {
      state.showHidden = false;
    }
    if (state.popoverOpen && !state.editingAccountId) {
      renderPopover();
    }

    try {
      const res = await rpcCall('set-hidden', { accountId, hidden: desired });
      if (destroyed) return { ok: false, error: 'UI destroyed' };
      if (res && res.ok) {
        if (Array.isArray(res.accounts) && !reorderInFlight && !isDragActive()) {
          state.accounts = res.accounts;
          syncOrderMetaFromResponse(res);
        }
        if (res.activeId) state.activeId = res.activeId;
        if (!state.accounts.some((a) => a.hidden)) state.showHidden = false;
        updateFooterContent();
        if (state.popoverOpen && !state.editingAccountId && !isDragActive()) {
          renderPopover();
        }
        showToast(desired ? `${displayLabel} gizlendi` : `${displayLabel} gösterildi`, 'info', 2200);
        return res;
      }
      state.accounts = state.accounts.map((a) => (a.id === accountId ? { ...a, hidden: prevHidden } : a));
      state.showHidden = prevShowHidden;
      if (state.popoverOpen && !state.editingAccountId && !isDragActive()) renderPopover();
      showToast(res?.error || 'Gizleme durumu kaydedilemedi', 'error', 3400);
      return res || { ok: false, error: 'Gizleme durumu kaydedilemedi' };
    } catch (err) {
      if (destroyed) return { ok: false, error: 'UI destroyed' };
      state.accounts = state.accounts.map((a) => (a.id === accountId ? { ...a, hidden: prevHidden } : a));
      state.showHidden = prevShowHidden;
      if (state.popoverOpen && !state.editingAccountId && !isDragActive()) renderPopover();
      showToast(err?.message || 'Gizleme durumu kaydedilemedi', 'error', 3400);
      return { ok: false, error: err?.message || 'Gizleme durumu kaydedilemedi' };
    }
  }

  async function resetAccountOrder() {
    if (destroyed || state.editingAccountId || state.isSwitching) {
      return { ok: false, unchanged: true };
    }
    cancelDrag({ skipDeferred: true });
    pendingReorderIds = null;
    try {
      const res = await rpcCall('reorder-accounts', { accountIds: [] });
      if (destroyed) return { ok: false, error: 'UI destroyed' };
      if (res && res.ok) {
        state.hasCustomOrder = false;
        if (Array.isArray(res.accounts)) {
          state.accounts = res.accounts;
          syncOrderMetaFromResponse(res);
        }
        if (res.activeId) state.activeId = res.activeId;
        updateFooterContent();
        if (state.popoverOpen && !state.editingAccountId) {
          renderPopover();
        }
        showToast('Varsayılan kota sıralamasına dönüldü', 'info', 2200);
        return res;
      }
      showToast(res?.error || 'Sıralama sıfırlanamadı', 'error', 3400);
      return res || { ok: false, error: 'Sıralama sıfırlanamadı' };
    } catch (err) {
      if (destroyed) return { ok: false, error: 'UI destroyed' };
      showToast(err?.message || 'Sıralama sıfırlanamadı', 'error', 3400);
      return { ok: false, error: err?.message || 'Sıralama sıfırlanamadı' };
    }
  }

  // =========================================================================
  // ACCOUNT REORDERING (OPTIMISTIC + COALESCED RPC + POINTER DRAG & DROP)
  // =========================================================================
  function buildReorderedAccounts(accounts, nextIds) {
    if (!Array.isArray(accounts) || !accounts.length) return [];
    if (!Array.isArray(nextIds) || !nextIds.length) return accounts.slice();
    const byId = new Map();
    for (const acc of accounts) {
      if (acc && typeof acc.id === 'string') byId.set(acc.id, acc);
    }
    const ordered = [];
    const seen = new Set();
    for (const rawId of nextIds) {
      if (typeof rawId !== 'string' || seen.has(rawId)) continue;
      const item = byId.get(rawId);
      if (item) {
        seen.add(rawId);
        ordered.push(item);
      }
    }
    for (const acc of accounts) {
      if (acc && !seen.has(acc.id)) {
        seen.add(acc.id);
        ordered.push(acc);
      }
    }
    return ordered;
  }

  function isSameAccountOrder(listA, listB) {
    if (!Array.isArray(listA) || !Array.isArray(listB) || listA.length !== listB.length) return false;
    for (let i = 0; i < listA.length; i += 1) {
      if (listA[i]?.id !== listB[i]?.id) return false;
    }
    return true;
  }

  function flushReorderQueue() {
    if (reorderFlushPromise) return reorderFlushPromise;
    reorderInFlight = true;
    reorderFlushPromise = (async () => {
      let lastResult = { ok: true, accounts: state.accounts };
      try {
        while (!destroyed && pendingReorderIds) {
          const idsToSend = pendingReorderIds;
          pendingReorderIds = null;
          try {
            const res = await rpcCall('reorder-accounts', { accountIds: idsToSend });
            if (destroyed) return { ok: false, error: 'UI destroyed' };
            lastResult = res || { ok: false, error: 'Hesap sırası kaydedilemedi' };
            if (res && res.ok) {
              const confirmedAccounts = Array.isArray(res.accounts)
                ? res.accounts
                : buildReorderedAccounts(state.accounts, idsToSend);
              reorderRollbackAccounts = confirmedAccounts.slice();
              reorderRollbackCustomOrder = typeof res.hasCustomOrder === 'boolean' ? res.hasCustomOrder : idsToSend.length > 0;
              if (!pendingReorderIds && !isDragActive()) {
                state.accounts = confirmedAccounts;
                syncOrderMetaFromResponse(res);
                if (res.activeId) state.activeId = res.activeId;
                updateFooterContent();
                if (state.popoverOpen && !state.editingAccountId) {
                  renderPopover();
                }
              }
            } else {
              pendingReorderIds = null;
              if (Array.isArray(reorderRollbackAccounts)) {
                state.accounts = reorderRollbackAccounts.slice();
              }
              state.hasCustomOrder = reorderRollbackCustomOrder;
              updateFooterContent();
              if (state.popoverOpen && !state.editingAccountId && !isDragActive()) {
                renderPopover();
              }
              showToast(res?.error || 'Hesap sırası kaydedilemedi', 'error', 3600);
              break;
            }
          } catch (err) {
            if (destroyed) return { ok: false, error: 'UI destroyed' };
            lastResult = { ok: false, error: err?.message || 'Hesap sırası kaydedilemedi' };
            pendingReorderIds = null;
            if (Array.isArray(reorderRollbackAccounts)) {
              state.accounts = reorderRollbackAccounts.slice();
            }
            state.hasCustomOrder = reorderRollbackCustomOrder;
            updateFooterContent();
            if (state.popoverOpen && !state.editingAccountId && !isDragActive()) {
              renderPopover();
            }
            showToast(err?.message || 'Hesap sırası kaydedilemedi', 'error', 3600);
            break;
          }
        }
      } finally {
        reorderInFlight = false;
        reorderRollbackAccounts = null;
        reorderFlushPromise = null;
      }
      return lastResult;
    })();
    return reorderFlushPromise;
  }

  function commitAccountOrder(nextIds, focusSpec) {
    if (destroyed) return Promise.resolve({ ok: false, error: 'UI destroyed' });
    if (!Array.isArray(nextIds) || state.accounts.length < 2) {
      return Promise.resolve({ ok: false, error: 'Sıralanacak yeterli hesap yok' });
    }
    const baseAccounts = getDisplayAccounts();
    const nextAccounts = buildReorderedAccounts(baseAccounts, nextIds);
    if (state.hasCustomOrder && isSameAccountOrder(baseAccounts, nextAccounts)) {
      return Promise.resolve({ ok: true, unchanged: true, accounts: state.accounts });
    }
    if (!reorderInFlight) {
      reorderRollbackAccounts = state.accounts.slice();
      reorderRollbackCustomOrder = state.hasCustomOrder;
    }
    state.accounts = nextAccounts;
    state.hasCustomOrder = true;
    pendingReorderIds = nextAccounts.map((a) => a.id);
    deferredPushUpdate = null;
    if (state.popoverOpen && !state.editingAccountId && !isDragActive()) {
      renderPopover(focusSpec);
    }
    return flushReorderQueue();
  }

  function moveAccountByDelta(accountId, delta, focusSpec) {
    if (destroyed || state.editingAccountId || state.isSwitching) {
      return Promise.resolve({ ok: false, unchanged: true });
    }
    const visible = getVisibleAccounts();
    if (visible.length < 2) return Promise.resolve({ ok: false, unchanged: true });
    const idx = visible.findIndex((a) => a.id === accountId);
    if (idx === -1) return Promise.resolve({ ok: false, unchanged: true });
    const step = Number(delta) || 0;
    const targetIdx = Math.max(0, Math.min(visible.length - 1, idx + step));
    if (targetIdx === idx) return Promise.resolve({ ok: true, unchanged: true });
    const ids = visible.map((a) => a.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(targetIdx, 0, moved);
    const hiddenIds = getHiddenAccountsList().map((a) => a.id);
    return commitAccountOrder([...ids, ...hiddenIds], focusSpec);
  }

  function moveAccountToEdge(accountId, toEnd, focusSpec) {
    if (destroyed || state.editingAccountId || state.isSwitching) {
      return Promise.resolve({ ok: false, unchanged: true });
    }
    const visible = getVisibleAccounts();
    if (visible.length < 2) return Promise.resolve({ ok: false, unchanged: true });
    const idx = visible.findIndex((a) => a.id === accountId);
    if (idx === -1) return Promise.resolve({ ok: false, unchanged: true });
    const targetIdx = toEnd ? visible.length - 1 : 0;
    if (targetIdx === idx) return Promise.resolve({ ok: true, unchanged: true });
    const ids = visible.map((a) => a.id);
    const [moved] = ids.splice(idx, 1);
    ids.splice(targetIdx, 0, moved);
    const hiddenIds = getHiddenAccountsList().map((a) => a.id);
    return commitAccountOrder([...ids, ...hiddenIds], focusSpec);
  }

  function clearDropIndicators(listEl) {
    const scope = listEl || (popoverEl ? popoverEl.querySelector('.ag-as-list') : null);
    if (!scope) return;
    const rows = scope.querySelectorAll('.ag-as-row');
    for (const r of rows) {
      r.classList.remove('is-drop-before', 'is-drop-after');
    }
  }

  function updateDragDropTarget(clientY) {
    if (!dragState || !dragState.listEl) return;
    const rows = Array.from(dragState.listEl.querySelectorAll('.ag-as-row:not(.is-hidden-row)'));
    for (const r of rows) {
      r.classList.remove('is-drop-before', 'is-drop-after');
    }
    let insertIdx = rows.length;
    for (let i = 0; i < rows.length; i += 1) {
      const rect = rows[i].getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (clientY < midY) {
        insertIdx = i;
        break;
      }
    }
    dragState.insertIdx = insertIdx;
    if (insertIdx !== dragState.fromIdx && insertIdx !== dragState.fromIdx + 1) {
      if (insertIdx < rows.length) {
        rows[insertIdx].classList.add('is-drop-before');
      } else if (rows.length > 0) {
        rows[rows.length - 1].classList.add('is-drop-after');
      }
    }
  }

  function runDragAutoScroll() {
    dragAutoScrollRaf = 0;
    if (!dragState || !dragState.active || !dragState.listEl) return;
    const listEl = dragState.listEl;
    const rect = listEl.getBoundingClientRect();
    const edgePx = 28;
    let delta = 0;
    if (dragState.lastY < rect.top + edgePx && listEl.scrollTop > 0) {
      delta = -Math.max(2, Math.round(((rect.top + edgePx - dragState.lastY) / edgePx) * 7));
    } else if (
      dragState.lastY > rect.bottom - edgePx &&
      listEl.scrollTop + listEl.clientHeight < listEl.scrollHeight
    ) {
      delta = Math.max(2, Math.round(((dragState.lastY - (rect.bottom - edgePx)) / edgePx) * 7));
    }
    if (delta !== 0) {
      listEl.scrollTop += delta;
      updateDragDropTarget(dragState.lastY);
    }
    dragAutoScrollRaf = requestAnimationFrame(runDragAutoScroll);
  }

  function cleanupDragVisualsAndListeners() {
    if (dragAutoScrollRaf) {
      cancelAnimationFrame(dragAutoScrollRaf);
      dragAutoScrollRaf = 0;
    }
    window.removeEventListener('pointermove', onDragPointerMove, true);
    window.removeEventListener('pointerup', onDragPointerUp, true);
    window.removeEventListener('pointercancel', onDragPointerCancel, true);
    window.removeEventListener('blur', onDragWindowBlur);
    if (popoverEl) {
      popoverEl.classList.remove('is-dragging-list');
    }
    if (dragState) {
      if (dragState.rowEl) dragState.rowEl.classList.remove('is-dragging');
      clearDropIndicators(dragState.listEl);
    }
    dragState = null;
  }

  function cancelDrag(opts) {
    if (!dragState) return;
    const wasActive = dragState.active;
    cleanupDragVisualsAndListeners();
    if (wasActive) {
      suppressRowClickUntil = Date.now() + 220;
      suppressOutsideClickUntil = Date.now() + 220;
    }
    if (!opts?.skipDeferred && deferredPushUpdate && !destroyed) {
      const pending = deferredPushUpdate;
      deferredPushUpdate = null;
      handlePushUpdate(pending);
    }
  }

  function onDragPointerMove(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    dragState.lastY = ev.clientY;
    if (!dragState.active) {
      const dx = Math.abs(ev.clientX - dragState.startX);
      const dy = Math.abs(ev.clientY - dragState.startY);
      if (Math.max(dx, dy) < dragState.threshold) return;
      dragState.active = true;
      if (popoverEl) popoverEl.classList.add('is-dragging-list');
      if (dragState.rowEl) dragState.rowEl.classList.add('is-dragging');
      if (!dragAutoScrollRaf) {
        dragAutoScrollRaf = requestAnimationFrame(runDragAutoScroll);
      }
    }
    ev.preventDefault();
    updateDragDropTarget(ev.clientY);
  }

  function onDragPointerUp(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    const { active, fromIdx, accountId } = dragState;
    let finalInsertIdx = dragState.insertIdx;
    if (active) {
      updateDragDropTarget(ev.clientY);
      finalInsertIdx = dragState.insertIdx;
      suppressRowClickUntil = Date.now() + 260;
      suppressOutsideClickUntil = Date.now() + 260;
    }
    cleanupDragVisualsAndListeners();

    if (active && finalInsertIdx !== fromIdx && finalInsertIdx !== fromIdx + 1) {
      const visible = getVisibleAccounts();
      const ids = visible.map((a) => a.id);
      const currentFrom = ids.indexOf(accountId);
      if (currentFrom !== -1) {
        const [movedId] = ids.splice(currentFrom, 1);
        const destIdx = Math.max(
          0,
          Math.min(ids.length, finalInsertIdx > currentFrom ? finalInsertIdx - 1 : finalInsertIdx)
        );
        ids.splice(destIdx, 0, movedId);
        const hiddenIds = getHiddenAccountsList().map((a) => a.id);
        void commitAccountOrder([...ids, ...hiddenIds]);
        return;
      }
    }
    if (deferredPushUpdate && !destroyed) {
      const pending = deferredPushUpdate;
      deferredPushUpdate = null;
      handlePushUpdate(pending);
    }
  }

  function onDragPointerCancel(ev) {
    if (!dragState || ev.pointerId !== dragState.pointerId) return;
    cancelDrag();
  }

  function onDragWindowBlur() {
    cancelDrag();
  }

  function startPointerDrag(e, accountId, rowEl, thresholdPx) {
    const visible = getVisibleAccounts();
    if (destroyed || state.editingAccountId || state.isSwitching || visible.length < 2 || dragState) {
      return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const fromIdx = visible.findIndex((a) => a.id === accountId);
    if (fromIdx === -1) return;
    const listEl = popoverEl ? popoverEl.querySelector('.ag-as-list') : null;
    if (!listEl) return;

    dragState = {
      pointerId: e.pointerId,
      accountId,
      fromIdx,
      rowEl,
      listEl,
      startX: e.clientX,
      startY: e.clientY,
      lastY: e.clientY,
      threshold: typeof thresholdPx === 'number' ? thresholdPx : 4,
      active: false,
      insertIdx: fromIdx,
    };

    window.addEventListener('pointermove', onDragPointerMove, true);
    window.addEventListener('pointerup', onDragPointerUp, true);
    window.addEventListener('pointercancel', onDragPointerCancel, true);
    window.addEventListener('blur', onDragWindowBlur);
  }

  function capturePopoverFocus() {
    if (!popoverEl) return null;
    const active = document.activeElement;
    if (!active || !popoverEl.contains(active)) return null;
    const row = active.closest ? active.closest('.ag-as-row') : null;
    const accountId = row ? row.getAttribute('data-account-id') : null;
    if (!accountId) return null;
    if (active.classList.contains('ag-as-drag-handle')) return { kind: 'handle', accountId };
    if (active.classList.contains('ag-as-move-btn')) {
      const dir = active.getAttribute('data-dir');
      return { kind: dir === 'down' ? 'move-down' : 'move-up', accountId };
    }
    if (active.classList.contains('ag-as-row-main')) return { kind: 'main', accountId };
    if (active.classList.contains('ag-as-hide-btn')) return { kind: 'hide', accountId };
    if (active.classList.contains('ag-as-edit-btn')) return { kind: 'edit', accountId };
    return null;
  }

  function restorePopoverFocus(focusSpec) {
    if (!popoverEl || !focusSpec || !focusSpec.accountId) return;
    const rows = popoverEl.querySelectorAll('.ag-as-row');
    let targetRow = null;
    for (const r of rows) {
      if (r.getAttribute('data-account-id') === focusSpec.accountId) {
        targetRow = r;
        break;
      }
    }
    if (!targetRow) return;
    let targetEl = null;
    if (focusSpec.kind === 'handle') {
      targetEl = targetRow.querySelector('.ag-as-drag-handle:not(:disabled)');
    } else if (focusSpec.kind === 'move-up') {
      targetEl =
        targetRow.querySelector('.ag-as-move-btn[data-dir="up"]:not(:disabled)') ||
        targetRow.querySelector('.ag-as-move-btn[data-dir="down"]:not(:disabled)') ||
        targetRow.querySelector('.ag-as-drag-handle:not(:disabled)');
    } else if (focusSpec.kind === 'move-down') {
      targetEl =
        targetRow.querySelector('.ag-as-move-btn[data-dir="down"]:not(:disabled)') ||
        targetRow.querySelector('.ag-as-move-btn[data-dir="up"]:not(:disabled)') ||
        targetRow.querySelector('.ag-as-drag-handle:not(:disabled)');
    } else if (focusSpec.kind === 'main') {
      targetEl = targetRow.querySelector('.ag-as-row-main');
    } else if (focusSpec.kind === 'hide') {
      targetEl = targetRow.querySelector('.ag-as-hide-btn:not(:disabled)');
    } else if (focusSpec.kind === 'edit') {
      targetEl = targetRow.querySelector('.ag-as-edit-btn');
    }
    if (targetEl && typeof targetEl.focus === 'function') {
      try {
        targetEl.focus({ preventScroll: true });
      } catch {
        try {
          targetEl.focus();
        } catch {}
      }
    }
  }

  function renderPopover(focusSpec) {
    if (destroyed || !state.popoverOpen) return;

    if (!popoverEl) {
      popoverEl = createEl('div', '', {
        id: POPOVER_ID,
        role: 'dialog',
        'aria-label': 'Hesap Değiştirici',
      });
      popoverEl.addEventListener('click', (e) => {
        e.stopPropagation();
      });
      (document.body || document.documentElement).appendChild(popoverEl);
    }

    const prevFocus = focusSpec || capturePopoverFocus();
    const prevList = popoverEl ? popoverEl.querySelector('.ag-as-list') : null;
    const prevScrollTop = prevList ? prevList.scrollTop : 0;

    popoverEl.textContent = '';

    const nowMs = Date.now();
    const visibleAccounts = getVisibleAccounts(nowMs);
    const hiddenAccounts = getHiddenAccountsList(nowMs);
    if (hiddenAccounts.length === 0 && state.showHidden) {
      state.showHidden = false;
    }

    // Header
    const head = createEl('div', 'ag-as-pop-head');
    const title = createEl('span', 'ag-as-pop-title');
    title.textContent = 'Hesaplar';

    const headActions = createEl('div', 'ag-as-head-actions');

    if (hiddenAccounts.length > 0) {
      const hiddenToggleBtn = createEl(
        'button',
        `ag-as-head-toggle${state.showHidden ? ' is-active' : ''}`,
        {
          type: 'button',
          'data-ag-as-action': 'toggle-hidden',
          'aria-pressed': state.showHidden ? 'true' : 'false',
          title: state.showHidden
            ? 'Gizli hesapları kapat'
            : `Gizli hesapları göster (${hiddenAccounts.length})`,
          'aria-label': state.showHidden
            ? 'Gizli hesapları kapat'
            : `Gizli hesapları göster (${hiddenAccounts.length})`,
        }
      );
      hiddenToggleBtn.appendChild(state.showHidden ? eyeIconSvg(11.5) : eyeOffIconSvg(11.5));
      const hiddenCntSpan = createEl('span');
      hiddenCntSpan.textContent = String(hiddenAccounts.length);
      hiddenToggleBtn.appendChild(hiddenCntSpan);
      hiddenToggleBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.showHidden = !state.showHidden;
        renderPopover();
        if (state.showHidden && popoverEl) {
          const sep = popoverEl.querySelector('.ag-as-hidden-sep');
          if (sep && typeof sep.scrollIntoView === 'function') {
            sep.scrollIntoView({ block: 'nearest' });
          }
        }
      });
      headActions.appendChild(hiddenToggleBtn);
    }

    if (state.hasCustomOrder && state.accounts.length > 1) {
      const resetOrderBtn = createEl('button', 'ag-as-head-toggle', {
        type: 'button',
        'data-ag-as-action': 'reset-order',
        title: 'Varsayılan kota sıralamasına dön (5h ↓ · 7d ↓)',
        'aria-label': 'Varsayılan kota sıralamasına dön',
      });
      if (state.isSwitching || state.editingAccountId) resetOrderBtn.disabled = true;
      resetOrderBtn.appendChild(sortIconSvg(11));
      const resetTxt = createEl('span');
      resetTxt.textContent = 'Oto';
      resetOrderBtn.appendChild(resetTxt);
      resetOrderBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        void resetAccountOrder();
      });
      headActions.appendChild(resetOrderBtn);
    }

    const liveRefreshBtn = createEl('button', `ag-as-live-btn${state.isLiveRefreshing ? ' is-spinning' : ''}`, {
      type: 'button',
      'data-ag-as-action': 'refresh-live',
      title: 'Google API üzerinden tüm hesapların kotasını doğrudan yenile (Cockpit Tools gibi)',
      'aria-label': 'Canlı kota yenile',
    });
    if (state.isLiveRefreshing) liveRefreshBtn.disabled = true;
    liveRefreshBtn.appendChild(liveRefreshIconSvg(11.5));
    const liveBtnTxt = createEl('span');
    liveBtnTxt.textContent = state.isLiveRefreshing ? 'Yenileniyor' : 'Canlı';
    liveRefreshBtn.appendChild(liveBtnTxt);
    liveRefreshBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      void handleRefreshLive();
    });

    const refreshBtn = createEl('button', `ag-as-icon-btn${state.isRefreshing ? ' is-spinning' : ''}`, {
      type: 'button',
      'data-ag-as-action': 'refresh-cache',
      title: 'Yerel önbellekten yenile',
      'aria-label': 'Önbellekten yenile',
    });
    refreshBtn.appendChild(refreshIconSvg(12.5));
    refreshBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      refreshBtn.classList.add('is-spinning');
      void handleRefreshCache();
    });

    headActions.appendChild(liveRefreshBtn);
    headActions.appendChild(refreshBtn);
    head.appendChild(title);
    head.appendChild(headActions);
    popoverEl.appendChild(head);

    const canReorder = visibleAccounts.length > 1;
    const hasAnyShownRows = visibleAccounts.length > 0 || (state.showHidden && hiddenAccounts.length > 0);

    // Table Column Header (Option #6: Hesap | 5h | 7d)
    if (hasAnyShownRows) {
      const tableHead = createEl('div', `ag-as-table-head${canReorder ? ' is-reorderable' : ''}`);
      if (canReorder) {
        const colDrag = createEl('span', '', { 'aria-hidden': 'true' });
        tableHead.appendChild(colDrag);
      }
      const colName = createEl('span');
      colName.textContent = 'Hesap';
      const col5h = createEl('span', 'ag-as-table-head-num');
      col5h.textContent = '5h';
      const col7d = createEl('span', 'ag-as-table-head-num');
      col7d.textContent = '7d';
      const colEdit = createEl('span');
      tableHead.appendChild(colName);
      tableHead.appendChild(col5h);
      tableHead.appendChild(col7d);
      tableHead.appendChild(colEdit);
      popoverEl.appendChild(tableHead);
    }

    // Accounts List
    const listEl = createEl('div', 'ag-as-list');
    let inputToFocus = null;

    const buildAccountRow = (acc, idx, totalCount, isHiddenRow) => {
      const isAct = isAccountActive(acc);
      const isEditing = state.editingAccountId === acc.id;
      const displayLabel = getDisplayLabel(acc);
      const rowReorderable = canReorder && !isHiddenRow;
      const row = createEl(
        'div',
        `ag-as-row${canReorder ? ' is-reorderable' : ''}${isAct ? ' is-active' : ''}${acc.disabled ? ' is-disabled' : ''}${isHiddenRow ? ' is-hidden-row' : ''}`,
        { 'data-account-id': acc.id, 'data-account-index': String(idx) }
      );

      if (rowReorderable) {
        const dragHandle = createEl('button', 'ag-as-drag-handle', {
          type: 'button',
          'data-ag-as-action': 'drag-handle',
          title: 'Sıralamak için sürükle (↑/↓ ok tuşları)',
          'aria-label': `${displayLabel} hesabını sırala (Yukarı/Aşağı ok tuşları)`,
        });
        if (state.editingAccountId || state.isSwitching) {
          dragHandle.disabled = true;
        }
        dragHandle.appendChild(gripIconSvg(12));
        dragHandle.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
        });
        dragHandle.addEventListener('pointerdown', (e) => {
          if (state.editingAccountId || state.isSwitching) return;
          e.stopPropagation();
          startPointerDrag(e, acc.id, row, 3);
        });
        dragHandle.addEventListener('keydown', (e) => {
          if (state.editingAccountId || state.isSwitching) return;
          if (e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            void moveAccountByDelta(acc.id, -1, { kind: 'handle', accountId: acc.id });
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            void moveAccountByDelta(acc.id, 1, { kind: 'handle', accountId: acc.id });
          } else if (e.key === 'Home') {
            e.preventDefault();
            e.stopPropagation();
            void moveAccountToEdge(acc.id, false, { kind: 'handle', accountId: acc.id });
          } else if (e.key === 'End') {
            e.preventDefault();
            e.stopPropagation();
            void moveAccountToEdge(acc.id, true, { kind: 'handle', accountId: acc.id });
          }
        });
        row.appendChild(dragHandle);
      } else if (canReorder) {
        row.appendChild(createEl('span', 'ag-as-drag-spacer', { 'aria-hidden': 'true' }));
      }

      const main = createEl('div', 'ag-as-row-main', {
        role: 'button',
        tabindex: acc.disabled ? '-1' : '0',
        'aria-disabled': acc.disabled ? 'true' : 'false',
      });

      // Col 1: Account label + tier badge
      const nameCell = createEl('div', 'ag-as-cell-name');
      if (isEditing) {
        let cancelledByEscape = false;
        const myEditSession = state.editingSessionId;
        const input = createEl('input', 'ag-as-label-input', {
          type: 'text',
          maxlength: '40',
          placeholder: acc.defaultLabel || 'Hesap',
          'aria-label': 'Hesap etiketi',
        });
        input.value = state.editingDraft;
        input.addEventListener('click', (e) => e.stopPropagation());
        input.addEventListener('pointerdown', (e) => e.stopPropagation());
        input.addEventListener('input', () => {
          state.editingDraft = input.value;
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commitLabelEdit(acc.id, input.value, myEditSession);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelledByEscape = true;
            cancelLabelEdit();
          }
        });
        input.addEventListener('blur', () => {
          if (cancelledByEscape || !input.isConnected) return;
          setTimeout(() => {
            if (
              !destroyed &&
              !cancelledByEscape &&
              state.editingAccountId === acc.id &&
              state.editingSessionId === myEditSession
            ) {
              commitLabelEdit(acc.id, input.value, myEditSession);
            }
          }, 120);
        });
        nameCell.appendChild(input);
        inputToFocus = input;
      } else {
        const lbl = createEl('span', 'ag-as-row-label');
        lbl.textContent = displayLabel;
        nameCell.appendChild(lbl);

        const tierText = formatTier(acc.tier);
        if (tierText) {
          const tierBadge = createEl('span', 'ag-as-tier-badge', { 'data-tier': tierText });
          tierBadge.textContent = tierText;
          nameCell.appendChild(tierBadge);
        }

        if (acc.disabled) {
          const disBadge = createEl('span', 'ag-as-tier-badge');
          disBadge.textContent = 'Pasif';
          nameCell.appendChild(disBadge);
        }
      }
      main.appendChild(nameCell);

      // Col 2: 5h % + reset
      const eff = getEffectiveQuota(acc, nowMs);
      const q5Cell = createEl('div', 'ag-as-cell-q');
      const q5Pct = createEl('div', 'ag-as-cell-pct');
      q5Pct.textContent = formatQuotaPct(eff.quota5h);
      const q5Reset = createEl('div', 'ag-as-cell-reset');
      q5Reset.textContent = formatResetTime(eff.reset5h, nowMs) || '—';
      q5Cell.appendChild(q5Pct);
      q5Cell.appendChild(q5Reset);
      main.appendChild(q5Cell);

      // Col 3: 7d % + reset
      const q7Cell = createEl('div', 'ag-as-cell-q');
      const q7Pct = createEl('div', 'ag-as-cell-pct');
      q7Pct.textContent = formatQuotaPct(eff.quotaWeekly);
      const q7Reset = createEl('div', 'ag-as-cell-reset');
      q7Reset.textContent = formatResetTime(eff.resetWeekly, nowMs) || '—';
      q7Cell.appendChild(q7Pct);
      q7Cell.appendChild(q7Reset);
      main.appendChild(q7Cell);

      if (rowReorderable && !isEditing) {
        main.addEventListener('pointerdown', (e) => {
          if (state.editingAccountId || state.isSwitching) return;
          startPointerDrag(e, acc.id, row, 6);
        });
      }

      main.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (Date.now() < suppressRowClickUntil || isDragActive()) return;
        if (state.editingAccountId === acc.id) return;
        handleSwitchAccount(acc);
      });
      main.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || state.editingAccountId === acc.id) return;
        if (rowReorderable && e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowUp') {
          e.preventDefault();
          e.stopPropagation();
          void moveAccountByDelta(acc.id, -1, { kind: 'main', accountId: acc.id });
          return;
        }
        if (rowReorderable && e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowDown') {
          e.preventDefault();
          e.stopPropagation();
          void moveAccountByDelta(acc.id, 1, { kind: 'main', accountId: acc.id });
          return;
        }
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          e.stopPropagation();
          handleSwitchAccount(acc);
        }
      });

      row.appendChild(main);

      if (!isEditing) {
        const actionsWrap = createEl('div', 'ag-as-row-actions');

        if (rowReorderable) {
          const moveGroup = createEl('div', 'ag-as-move-group');

          const upBtn = createEl('button', 'ag-as-move-btn', {
            type: 'button',
            'data-dir': 'up',
            'data-ag-as-action': 'move-up',
            title: 'Yukarı taşı',
            'aria-label': `${displayLabel} hesabını yukarı taşı`,
          });
          if (idx === 0 || state.isSwitching || state.editingAccountId) upBtn.disabled = true;
          upBtn.appendChild(chevronUpSvg(9.5));
          upBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
          upBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            void moveAccountByDelta(acc.id, -1, { kind: 'move-up', accountId: acc.id });
          });

          const downBtn = createEl('button', 'ag-as-move-btn', {
            type: 'button',
            'data-dir': 'down',
            'data-ag-as-action': 'move-down',
            title: 'Aşağı taşı',
            'aria-label': `${displayLabel} hesabını aşağı taşı`,
          });
          if (idx === totalCount - 1 || state.isSwitching || state.editingAccountId) downBtn.disabled = true;
          downBtn.appendChild(chevronDownSvg(9.5));
          downBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
          downBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            void moveAccountByDelta(acc.id, 1, { kind: 'move-down', accountId: acc.id });
          });

          moveGroup.appendChild(upBtn);
          moveGroup.appendChild(downBtn);
          actionsWrap.appendChild(moveGroup);
        }

        const hideBtn = createEl('button', `ag-as-hide-btn${isHiddenRow ? ' is-unhide' : ''}`, {
          type: 'button',
          'data-ag-as-action': isHiddenRow ? 'unhide-account' : 'hide-account',
          title: isHiddenRow ? 'Hesabı tekrar göster' : 'Hesabı gizle',
          'aria-label': isHiddenRow ? `${displayLabel} hesabını tekrar göster` : `${displayLabel} hesabını gizle`,
        });
        if (state.isSwitching || state.editingAccountId) hideBtn.disabled = true;
        hideBtn.appendChild(isHiddenRow ? eyeIconSvg(12) : eyeOffIconSvg(12));
        hideBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        hideBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          void handleToggleHidden(acc.id, !isHiddenRow);
        });
        actionsWrap.appendChild(hideBtn);

        const editBtn = createEl('button', 'ag-as-edit-btn', {
          type: 'button',
          title: 'Etiketi düzenle',
          'aria-label': 'Etiketi düzenle',
        });
        editBtn.appendChild(editIconSvg(12));
        editBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
        editBtn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          cancelDrag({ skipDeferred: true });
          state.editingAccountId = acc.id;
          state.editingDraft = acc.hasCustomLabel ? (acc.label || '') : '';
          state.editingSessionId += 1;
          renderPopover();
        });
        actionsWrap.appendChild(editBtn);

        row.appendChild(actionsWrap);
      }

      return row;
    };

    if (!state.accounts.length) {
      const empty = createEl('div', 'ag-as-empty');
      empty.textContent = state.loading ? 'Hesaplar yükleniyor...' : 'Kayıtlı hesap bulunamadı';
      listEl.appendChild(empty);
    } else {
      if (visibleAccounts.length === 0) {
        const empty = createEl('div', 'ag-as-empty');
        const emptyText = createEl('div');
        emptyText.textContent = 'Tüm hesaplar gizli';
        empty.appendChild(emptyText);
        if (!state.showHidden && hiddenAccounts.length > 0) {
          const revealBtn = createEl('button', 'ag-as-empty-link', {
            type: 'button',
            'data-ag-as-action': 'reveal-hidden-empty',
          });
          revealBtn.textContent = `Gizli hesapları göster (${hiddenAccounts.length})`;
          revealBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            state.showHidden = true;
            renderPopover();
          });
          empty.appendChild(revealBtn);
        }
        listEl.appendChild(empty);
      } else {
        for (let idx = 0; idx < visibleAccounts.length; idx += 1) {
          listEl.appendChild(buildAccountRow(visibleAccounts[idx], idx, visibleAccounts.length, false));
        }
      }

      if (state.showHidden && hiddenAccounts.length > 0) {
        const sep = createEl('div', 'ag-as-hidden-sep');
        const sepLbl = createEl('span');
        sepLbl.textContent = `Gizli hesaplar (${hiddenAccounts.length})`;
        sep.appendChild(sepLbl);
        listEl.appendChild(sep);
        for (let idx = 0; idx < hiddenAccounts.length; idx += 1) {
          listEl.appendChild(buildAccountRow(hiddenAccounts[idx], idx, hiddenAccounts.length, true));
        }
      }

      if (inputToFocus) {
        requestAnimationFrame(() => {
          try {
            inputToFocus.focus();
            inputToFocus.select();
          } catch {
            // ignore focus error
          }
        });
      }
    }
    popoverEl.appendChild(listEl);

    positionPopover();
    if (prevScrollTop > 0) {
      listEl.scrollTop = prevScrollTop;
    }
    if (!state.editingAccountId && prevFocus) {
      restorePopoverFocus(prevFocus);
    }
  }

  // =========================================================================
  // GLOBAL LISTENERS & OBSERVERS
  // =========================================================================
  function onDocumentClick(e) {
    if (!state.popoverOpen) return;
    if (isDragActive() || Date.now() < suppressOutsideClickUntil) return;
    const t = e.target;
    const pathNodes = typeof e.composedPath === 'function' ? e.composedPath() : [];
    if (popoverEl && (popoverEl.contains(t) || pathNodes.includes(popoverEl))) return;
    if (triggerBtn && (triggerBtn.contains(t) || pathNodes.includes(triggerBtn))) return;
    closePopover();
  }

  function onDocumentKeydown(e) {
    if (e.key === 'Escape') {
      if (isDragActive()) {
        e.preventDefault();
        e.stopPropagation();
        cancelDrag();
        return;
      }
      if (state.editingAccountId) {
        e.preventDefault();
        e.stopPropagation();
        cancelLabelEdit();
        return;
      }
      if (state.popoverOpen) {
        e.preventDefault();
        closePopover();
      }
      return;
    }

    if (
      state.popoverOpen &&
      !state.editingAccountId &&
      !state.isSwitching &&
      state.accounts.length > 1 &&
      popoverEl &&
      e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.key === 'ArrowUp' || e.key === 'ArrowDown')
    ) {
      const targetNode =
        e.target && e.target.nodeType === 1 && popoverEl.contains(e.target)
          ? e.target
          : document.activeElement &&
              document.activeElement.nodeType === 1 &&
              popoverEl.contains(document.activeElement)
            ? document.activeElement
            : null;
      if (!targetNode) return;
      const row = targetNode.closest ? targetNode.closest('.ag-as-row:not(.is-hidden-row)') : null;
      const accountId = row ? row.getAttribute('data-account-id') : null;
      if (!accountId || getVisibleAccounts().length < 2) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') {
        e.stopImmediatePropagation();
      }
      const focusKind = targetNode.closest('.ag-as-drag-handle')
        ? 'handle'
        : targetNode.closest('.ag-as-row-main')
          ? 'main'
          : targetNode.closest('.ag-as-hide-btn')
            ? 'hide'
            : targetNode.closest('.ag-as-edit-btn')
              ? 'edit'
              : 'main';
      const delta = e.key === 'ArrowUp' ? -1 : 1;
      void moveAccountByDelta(accountId, delta, { kind: focusKind, accountId });
    }
  }

  function onWindowResize() {
    if (!destroyed) {
      syncCollapsedState();
      if (state.popoverOpen) positionPopover();
    }
  }

  function onVisibilityChange() {
    if (!destroyed && !document.hidden) {
      void pollInMemoryQuota();
    }
  }

  function startObservers() {
    document.addEventListener('click', onDocumentClick, true);
    document.addEventListener('keydown', onDocumentKeydown, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('resize', onWindowResize);

    if (typeof MutationObserver === 'function') {
      domObserver = new MutationObserver((mutations) => {
        if (destroyed) return;
        for (const m of mutations) {
          const tgt = m.target;
          if (tgt && tgt.nodeType === 1 && tgt.closest && tgt.closest(`[${OWNED_ATTR}="1"]`)) {
            continue;
          }
          scheduleMount();
          break;
        }
      });
      domObserver.observe(document.documentElement, { childList: true, subtree: true });

      htmlAttrObserver = new MutationObserver(() => {
        if (!destroyed) syncCollapsedState();
      });
      htmlAttrObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-ag-cs-sidebar-collapsed', 'data-ag-cs-sidebar'],
      });
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearTimeout(toastTimer);
    clearTimeout(startupRetryTimer);
    if (liveQuotaTimer) {
      clearInterval(liveQuotaTimer);
      liveQuotaTimer = null;
    }
    if (mountRaf) {
      cancelAnimationFrame(mountRaf);
      mountRaf = 0;
    }

    document.removeEventListener('click', onDocumentClick, true);
    document.removeEventListener('keydown', onDocumentKeydown, true);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('resize', onWindowResize);

    if (domObserver) {
      domObserver.disconnect();
      domObserver = null;
    }
    if (htmlAttrObserver) {
      htmlAttrObserver.disconnect();
      htmlAttrObserver = null;
    }
    if (pulseShadowObs) {
      pulseShadowObs.disconnect();
      pulseShadowObs = null;
      pulseObservedHost = null;
    }
    if (sidebarResizeObs) {
      sidebarResizeObs.disconnect();
      sidebarResizeObs = null;
    }

    if (ourPulseBridge && window.__agPulseExternalBridge === ourPulseBridge) {
      try {
        if (prevPulseBridge) {
          window.__agPulseExternalBridge = prevPulseBridge;
        } else {
          delete window.__agPulseExternalBridge;
        }
      } catch {
        window.__agPulseExternalBridge = prevPulseBridge || undefined;
      }
    }
    ourPulseBridge = null;
    prevPulseBridge = null;

    for (const entry of pendingRpc.values()) {
      clearTimeout(entry.timer);
      try {
        entry.reject(new Error('UI destroyed'));
      } catch {}
    }
    pendingRpc.clear();

    cancelDrag({ skipDeferred: true });
    pendingReorderIds = null;
    reorderRollbackAccounts = null;
    deferredPushUpdate = null;

    closePopover();
    state.toast = null;
    renderToast();
    unmountFooter();

    if (styleEl && styleEl.parentNode) {
      styleEl.parentNode.removeChild(styleEl);
    }
    styleEl = null;

    document.querySelectorAll(`[${ROOT_ATTR}="1"]`).forEach((el) => {
      if (el.parentNode) el.parentNode.removeChild(el);
    });

    if (window.__agAccountSwitcherResolve === resolveRpc) {
      try {
        delete window.__agAccountSwitcherResolve;
      } catch {
        window.__agAccountSwitcherResolve = undefined;
      }
    }

    if (window.__agAccountSwitcherOnUpdate === handlePushUpdate) {
      try {
        delete window.__agAccountSwitcherOnUpdate;
      } catch {
        window.__agAccountSwitcherOnUpdate = undefined;
      }
    }

    if (window[GLOBAL_KEY] === api) {
      try {
        delete window[GLOBAL_KEY];
      } catch {
        window[GLOBAL_KEY] = undefined;
      }
    }
  }

  const api = {
    destroy,
    refresh: () => refreshAccounts({ silent: true }),
    refreshLive: () => handleRefreshLive(),
    reorderAccounts: (accountIds) => commitAccountOrder(accountIds),
    resetOrder: () => resetAccountOrder(),
    moveAccount: (accountId, delta) => moveAccountByDelta(accountId, delta),
    setAccountHidden: (accountId, hidden) => handleToggleHidden(accountId, hidden),
    setShowHidden: (show) => {
      state.showHidden = Boolean(show);
      if (state.popoverOpen && !state.editingAccountId) renderPopover();
    },
    openPopover,
    closePopover,
    getState: () => ({
      activeId: state.activeId,
      accountCount: state.accounts.length,
      visibleCount: getVisibleAccounts().length,
      hiddenCount: getHiddenAccountsList().length,
      accountIds: getDisplayAccounts().map((a) => a.id),
      hasCustomOrder: state.hasCustomOrder,
      showHidden: state.showHidden,
      popoverOpen: state.popoverOpen,
      isSwitching: state.isSwitching,
      isLiveRefreshing: state.isLiveRefreshing,
      isReordering: reorderInFlight,
      mounted: !!(triggerBtn && triggerBtn.isConnected),
    }),
  };

  window[GLOBAL_KEY] = api;

  function boot() {
    if (destroyed) return;
    installPulseBridgeTap();
    startObservers();
    mountFooter();
    void pollInMemoryQuota();
    liveQuotaTimer = setInterval(() => {
      if (!destroyed) void pollInMemoryQuota();
    }, 2000);
    refreshAccounts({ silent: true });
    startupRetryTimer = setTimeout(() => {
      if (!destroyed && !state.accounts.length) {
        refreshAccounts({ silent: true });
      }
    }, 1500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
