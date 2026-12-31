(function () {
  let tokenClient = null;
  let accessToken = null;
  let tokenExpiresAt = 0;
  let needsConsent = false;
  let inFlightTokenPromise = null;
  let activeResolve = null;
  let activeReject = null;
  let backupQueue = Promise.resolve();

  function hasClientId() {
    return !!(window.BUJO_CONFIG && window.BUJO_CONFIG.GOOGLE_CLIENT_ID && window.BUJO_CONFIG.GOOGLE_CLIENT_ID.trim());
  }

  function hasActiveToken() {
    return !!(accessToken && Date.now() < tokenExpiresAt - 60000);
  }

  function clearToken(requireConsent = false) {
    accessToken = null;
    tokenExpiresAt = 0;
    if (requireConsent) needsConsent = true;
  }

  function formatApiError(status, txt) {
    try {
      const obj = JSON.parse(txt);
      const msg = obj?.error?.message || obj?.error?.status || "";
      const reason = obj?.error?.details?.[0]?.reason || "";
      if (reason && msg) return `API ${status} (${reason}): ${msg}`;
      if (msg) return `API ${status}: ${msg}`;
    } catch {}
    return `API ${status}: ${String(txt || "").slice(0, 260)}`;
  }

  function nextDateStr(dk) {
    const [y, m, d] = dk.split("-").map(Number);
    const dt = new Date(y, m - 1, d + 1);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }

  function ensureToken(interactive = true, forceConsent = false) {
    if (!hasClientId()) {
      return Promise.reject(new Error("NO_CLIENT_ID"));
    }
    const wantConsent = forceConsent || needsConsent;
    if (hasActiveToken() && !wantConsent) {
      return Promise.resolve(accessToken);
    }
    if (!interactive) {
      return Promise.reject(new Error("TOKEN_EXPIRED"));
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      return Promise.reject(new Error("Google Sign-In script not loaded yet. Check your connection."));
    }
    if (inFlightTokenPromise) {
      return inFlightTokenPromise;
    }

    inFlightTokenPromise = new Promise((resolve, reject) => {
      activeResolve = resolve;
      activeReject = reject;

      if (!tokenClient) {
        // NOTE: Intentionally omit include_granted_scopes to avoid mixing legacy Fit scopes
        // with new Google Health API scopes.
        tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: window.BUJO_CONFIG.GOOGLE_CLIENT_ID.trim(),
          scope: window.BUJO_CONFIG.SCOPES,
          include_granted_scopes: false,
          callback: (resp) => {
            const res = activeResolve;
            const rej = activeReject;
            activeResolve = null;
            activeReject = null;
            inFlightTokenPromise = null;
            if (!res || !rej) return;

            if (resp.error) {
              return rej(new Error(resp.error_description || resp.error));
            }
            const requiredScopes = window.BUJO_CONFIG.SCOPES.split(/\s+/).filter(Boolean);
            const hasAll = typeof window.google.accounts.oauth2.hasGrantedAllScopes === "function"
              ? window.google.accounts.oauth2.hasGrantedAllScopes(resp, ...requiredScopes)
              : true;
            if (!hasAll) {
              clearToken(true);
              return rej(new Error("Please check BOTH Google Health and Google Drive boxes on the sign-in screen."));
            }
            needsConsent = false;
            accessToken = resp.access_token;
            tokenExpiresAt = Date.now() + (Number(resp.expires_in || 3600) * 1000);
            res(accessToken);
          },
          error_callback: (err) => {
            const rej = activeReject;
            activeResolve = null;
            activeReject = null;
            inFlightTokenPromise = null;
            if (rej) {
              rej(new Error(err?.message || err?.type || "Google sign-in popup was closed or blocked."));
            }
          }
        });
      }

      tokenClient.requestAccessToken({ prompt: wantConsent ? "consent" : "" });
    });

    return inFlightTokenPromise;
  }

  async function apiFetch(url, options = {}) {
    const interactive = options.interactive !== false;
    const fetchOpts = { ...options };
    delete fetchOpts.interactive;

    const token = await ensureToken(interactive);
    const res = await fetch(url, {
      ...fetchOpts,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(fetchOpts.headers || {})
      }
    });
    if (res.status === 401) {
      clearToken(false);
    } else if (res.status === 403) {
      clearToken(true);
    }
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(formatApiError(res.status, txt));
    }
    return res.json();
  }

  /**
   * Pulls Google Health API v4 daily steps (:dailyRollUp) and workouts (:list)
   * for the specified local calendar date (YYYY-MM-DD).
   */
  async function syncHealthForDate(targetDk, opts = {}) {
    const interactive = opts.interactive !== false;
    const base = window.BUJO_CONFIG.HEALTH_BASE_URL;
    const [y, m, d] = targetDk.split("-").map(Number);
    const nextDk = nextDateStr(targetDk);
    const [ny, nm, nd] = nextDk.split("-").map(Number);
    const items = [];

    // 1. Daily steps via :dailyRollUp using CivilDateTime closed-open [start, end)
    const stepsBody = {
      range: {
        start: { date: { year: y, month: m, day: d } },
        end: { date: { year: ny, month: nm, day: nd } }
      },
      windowSizeDays: 1
    };
    const stepsRes = await apiFetch(`${base}/steps/dataPoints:dailyRollUp`, {
      method: "POST",
      body: JSON.stringify(stepsBody),
      interactive
    });
    const stepPoints = stepsRes.rollupDataPoints || stepsRes.dailyRollupDataPoints || [];
    stepPoints.forEach((pt) => {
      const count = Number(pt.steps?.countSum ?? pt.countSum ?? 0);
      if (count > 0) {
        items.push({
          id: `gh_steps_${targetDk}`,
          externalId: `ghealth_rollup_steps_${targetDk}`,
          type: "Daily Steps (Google Health)",
          min: 0,
          cal: 0,
          steps: count,
          dist: 0,
          hr: 0,
          source: "GOOGLE_HEALTH",
          notes: "Synced from Google Health API"
        });
      }
    });

    // 2. Exercise sessions via :list using local civil time [targetDk, nextDk)
    const filter = encodeURIComponent(
      `exercise.interval.civil_start_time >= "${targetDk}T00:00:00" AND exercise.interval.civil_start_time < "${nextDk}T00:00:00"`
    );
    const exRes = await apiFetch(`${base}/exercise/dataPoints?page_size=25&filter=${filter}`, { interactive });
    const exPoints = exRes.dataPoints || [];
    exPoints.forEach((pt, idx) => {
      const ex = pt.exercise || {};
      const ms = ex.metricsSummary || {};
      let durSec = Number(String(ex.activeDuration || "").replace("s", "") || 0);
      if (!durSec && ex.interval?.startTime && ex.interval?.endTime) {
        const diff = (Date.parse(ex.interval.endTime) - Date.parse(ex.interval.startTime)) / 1000;
        if (diff > 0) durSec = diff;
      }
      const distKm = ms.distanceMillimeters != null
        ? Number((Number(ms.distanceMillimeters) / 1e6).toFixed(2))
        : Number(((ex.distance?.meters || 0) / 1000).toFixed(2));
      const calVal = ms.caloriesKcal ?? ex.energyBurned?.kilocalories ?? 0;
      const hrVal = ms.averageHeartRateBeatsPerMinute ?? ex.averageHeartRateBpm ?? 0;
      const stepsVal = Number(ms.steps || 0);
      items.push({
        id: `gh_ex_${pt.name || idx}`,
        externalId: pt.name || `ghealth_ex_${targetDk}_${idx}`,
        type: ex.displayName || ex.exerciseType || "Exercise Session",
        min: Math.round(durSec / 60),
        cal: Math.round(Number(calVal || 0)),
        steps: stepsVal,
        dist: distKm,
        hr: hrVal ? Math.round(Number(hrVal)) : 0,
        source: "GOOGLE_HEALTH",
        notes: ex.notes || "Synced from Google Health API"
      });
    });

    return items;
  }

  /**
   * Google Drive REST API v3 backup & restore inside private appDataFolder.
   */
  async function findBackupFileId(interactive = true) {
    const q = encodeURIComponent(`name = '${window.BUJO_CONFIG.DRIVE_BACKUP_FILE}' and 'appDataFolder' in parents and trashed = false`);
    const res = await apiFetch(
      `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&orderBy=modifiedTime%20desc&fields=files(id,name,modifiedTime)`,
      { interactive }
    );
    return (res.files && res.files.length) ? res.files[0].id : null;
  }

  async function _backupToDriveOnce(jsonObj, interactive = true) {
    const token = await ensureToken(interactive);
    const existingId = await findBackupFileId(interactive);
    const metadata = {
      name: window.BUJO_CONFIG.DRIVE_BACKUP_FILE,
      ...(existingId ? {} : { parents: ["appDataFolder"] })
    };
    const boundary = "bujo_boundary_" + Date.now();
    const body = [
      `--${boundary}`,
      "Content-Type: application/json; charset=UTF-8",
      "",
      JSON.stringify(metadata),
      `--${boundary}`,
      "Content-Type: application/json",
      "",
      JSON.stringify(jsonObj),
      `--${boundary}--`
    ].join("\r\n");

    const url = existingId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart`
      : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart";

    const res = await fetch(url, {
      method: existingId ? "PATCH" : "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": `multipart/related; boundary=${boundary}`
      },
      body
    });
    if (res.status === 401 || res.status === 403) clearToken();
    if (!res.ok) throw new Error(`Drive backup failed (${res.status})`);
    return res.json();
  }

  function backupToDrive(jsonObj, opts = {}) {
    const interactive = opts.interactive !== false;
    const run = backupQueue.then(() => _backupToDriveOnce(jsonObj, interactive));
    // Keep the queue alive even if one backup fails
    backupQueue = run.catch(() => {});
    return run;
  }

  async function restoreFromDrive(opts = {}) {
    const interactive = opts.interactive !== false;
    const token = await ensureToken(interactive);
    const fileId = await findBackupFileId(interactive);
    if (!fileId) throw new Error("No backup found in Google Drive yet.");
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.status === 401 || res.status === 403) clearToken();
    if (!res.ok) throw new Error(`Drive restore failed (${res.status})`);
    return res.json();
  }

  window.BuJoCloud = {
    hasClientId,
    hasActiveToken,
    clearToken,
    ensureToken,
    syncHealthForDate,
    backupToDrive,
    restoreFromDrive
  };
})();
