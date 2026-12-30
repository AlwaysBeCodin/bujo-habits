(function () {
  let tokenClient = null;
  let accessToken = null;
  let tokenExpiresAt = 0;

  function hasClientId() {
    return !!(window.BUJO_CONFIG && window.BUJO_CONFIG.GOOGLE_CLIENT_ID && window.BUJO_CONFIG.GOOGLE_CLIENT_ID.trim());
  }

  function ensureToken(interactive = true) {
    return new Promise((resolve, reject) => {
      if (!hasClientId()) {
        return reject(new Error("NO_CLIENT_ID"));
      }
      if (accessToken && Date.now() < tokenExpiresAt - 60000) {
        return resolve(accessToken);
      }
      if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
        return reject(new Error("Google Sign-In script not loaded yet. Check your connection."));
      }
      if (!tokenClient) {
        // NOTE: Intentionally omit include_granted_scopes to avoid mixing legacy Fit scopes
        // with new Google Health API scopes.
        tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: window.BUJO_CONFIG.GOOGLE_CLIENT_ID.trim(),
          scope: window.BUJO_CONFIG.SCOPES,
          include_granted_scopes: false,
          callback: (resp) => {
            if (resp.error) {
              reject(new Error(resp.error_description || resp.error));
            } else {
              accessToken = resp.access_token;
              tokenExpiresAt = Date.now() + (Number(resp.expires_in || 3600) * 1000);
              resolve(accessToken);
            }
          }
        });
      }
      tokenClient.requestAccessToken({ prompt: interactive ? "consent" : "" });
    });
  }

  async function apiFetch(url, options = {}) {
    const token = await ensureToken(true);
    const res = await fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`API ${res.status}: ${txt.slice(0, 180)}`);
    }
    return res.json();
  }

  /**
   * Pulls Google Health API v4 workouts (:list) and daily steps (:dailyRollUp)
   * for the specified date (YYYY-MM-DD).
   */
  async function syncHealthForDate(targetDk) {
    const base = window.BUJO_CONFIG.HEALTH_BASE_URL;
    const [y, m, d] = targetDk.split("-").map(Number);
    const items = [];

    // 1. Daily steps via :dailyRollUp
    const stepsBody = {
      range: {
        start: { year: y, month: m, day: d, hours: 0, minutes: 0, seconds: 0 },
        end: { year: y, month: m, day: d, hours: 23, minutes: 59, seconds: 59 }
      },
      windowSizeDays: 1
    };
    const stepsRes = await apiFetch(`${base}/steps/dataPoints:dailyRollUp`, {
      method: "POST",
      body: JSON.stringify(stepsBody)
    });
    const stepPoints = stepsRes.dailyRollupDataPoints || [];
    stepPoints.forEach((pt) => {
      const count = Number(pt.steps?.countSum || 0);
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

    // 2. Exercise sessions via :list
    const startIso = `${targetDk}T00:00:00Z`;
    const endIso = `${targetDk}T23:59:59Z`;
    const filter = encodeURIComponent(`exercise.interval.start_time >= "${startIso}" AND exercise.interval.start_time <= "${endIso}"`);
    const exRes = await apiFetch(`${base}/exercise/dataPoints?page_size=25&filter=${filter}`);
    const exPoints = exRes.dataPoints || [];
    exPoints.forEach((pt, idx) => {
      const ex = pt.exercise || {};
      const durSec = Number(ex.activeDuration?.replace("s", "") || 0);
      items.push({
        id: `gh_ex_${pt.name || idx}`,
        externalId: pt.name || `ghealth_ex_${targetDk}_${idx}`,
        type: ex.exerciseType || ex.displayName || "Exercise Session",
        min: Math.round(durSec / 60),
        cal: Math.round(Number(ex.energyBurned?.kilocalories || 0)),
        steps: 0,
        dist: Number(((ex.distance?.meters || 0) / 1000).toFixed(2)),
        hr: ex.averageHeartRateBpm ? Math.round(Number(ex.averageHeartRateBpm)) : 0,
        source: "GOOGLE_HEALTH",
        notes: ex.notes || "Synced from Google Health API"
      });
    });

    return items;
  }

  /**
   * Google Drive REST API v3 backup & restore inside private appDataFolder.
   */
  async function findBackupFileId() {
    const q = encodeURIComponent(`name = '${window.BUJO_CONFIG.DRIVE_BACKUP_FILE}' and 'appDataFolder' in parents and trashed = false`);
    const res = await apiFetch(`https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime)`);
    return (res.files && res.files.length) ? res.files[0].id : null;
  }

  async function backupToDrive(jsonObj) {
    const token = await ensureToken(true);
    const existingId = await findBackupFileId();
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
    if (!res.ok) throw new Error(`Drive backup failed (${res.status})`);
    return res.json();
  }

  async function restoreFromDrive() {
    const token = await ensureToken(true);
    const fileId = await findBackupFileId();
    if (!fileId) throw new Error("No backup found in Google Drive yet.");
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) throw new Error(`Drive restore failed (${res.status})`);
    return res.json();
  }

  function hasActiveToken() {
    return !!(accessToken && Date.now() < tokenExpiresAt - 60000);
  }

  window.BuJoCloud = {
    hasClientId,
    hasActiveToken,
    ensureToken,
    syncHealthForDate,
    backupToDrive,
    restoreFromDrive
  };
})();
