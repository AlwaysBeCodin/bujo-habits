(function () {
  const HEALTH_SCOPE = [
    "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
    "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly",
    "https://www.googleapis.com/auth/googlehealth.sleep.readonly"
  ].join(" ");
  const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";

  // Google Health API v4 rejects tokens that mix non-Health scopes (e.g. drive.appdata)
  // with "request contains disallowed oauth scopes", so each service gets its own isolated token.
  const clients = {
    health: { scope: HEALTH_SCOPE, tokenClient: null, accessToken: null, expiresAt: 0, needsConsent: false, inFlight: null, resolve: null, reject: null },
    drive:  { scope: DRIVE_SCOPE,  tokenClient: null, accessToken: null, expiresAt: 0, needsConsent: false, inFlight: null, resolve: null, reject: null }
  };

  let backupQueue = Promise.resolve();

  function hasClientId() {
    return !!(window.BUJO_CONFIG && window.BUJO_CONFIG.GOOGLE_CLIENT_ID && window.BUJO_CONFIG.GOOGLE_CLIENT_ID.trim());
  }

  function hasActiveToken(kind) {
    if (kind && clients[kind]) {
      const c = clients[kind];
      return !!(c.accessToken && Date.now() < c.expiresAt - 60000);
    }
    return hasActiveToken("health") || hasActiveToken("drive");
  }

  function clearToken(kind = null, requireConsent = false) {
    const keys = kind && clients[kind] ? [kind] : Object.keys(clients);
    keys.forEach((k) => {
      clients[k].accessToken = null;
      clients[k].expiresAt = 0;
      if (requireConsent) clients[k].needsConsent = true;
    });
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

  function ensureToken(interactive = true, kind = "health", forceConsent = false) {
    if (!hasClientId()) {
      return Promise.reject(new Error("NO_CLIENT_ID"));
    }
    const c = clients[kind] || clients.health;
    const wantConsent = forceConsent || c.needsConsent;
    if (hasActiveToken(kind) && !wantConsent) {
      return Promise.resolve(c.accessToken);
    }
    if (!interactive) {
      return Promise.reject(new Error("TOKEN_EXPIRED"));
    }
    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      return Promise.reject(new Error("Google Sign-In script not loaded yet. Check your connection."));
    }
    if (c.inFlight) {
      return c.inFlight;
    }

    c.inFlight = new Promise((resolve, reject) => {
      c.resolve = resolve;
      c.reject = reject;

      if (!c.tokenClient) {
        // NOTE: Keep include_granted_scopes false so Health and Drive tokens stay strictly isolated.
        c.tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: window.BUJO_CONFIG.GOOGLE_CLIENT_ID.trim(),
          scope: c.scope,
          include_granted_scopes: false,
          callback: (resp) => {
            const res = c.resolve;
            const rej = c.reject;
            c.resolve = null;
            c.reject = null;
            c.inFlight = null;
            if (!res || !rej) return;

            if (resp.error) {
              return rej(new Error(resp.error_description || resp.error));
            }
            const scopeList = c.scope.split(/\s+/).filter(Boolean);
            const hasScope = typeof window.google.accounts.oauth2.hasGrantedAllScopes === "function"
              ? window.google.accounts.oauth2.hasGrantedAllScopes(resp, ...scopeList)
              : true;
            if (!hasScope) {
              clearToken(kind, true);
              return rej(new Error(
                kind === "health"
                  ? "Please allow Google Health permission on the sign-in screen."
                  : "Please allow Google Drive app folder permission on the sign-in screen."
              ));
            }
            c.needsConsent = false;
            c.accessToken = resp.access_token;
            c.expiresAt = Date.now() + (Number(resp.expires_in || 3600) * 1000);
            res(c.accessToken);
          },
          error_callback: (err) => {
            const rej = c.reject;
            c.resolve = null;
            c.reject = null;
            c.inFlight = null;
            if (rej) {
              rej(new Error(err?.message || err?.type || "Google sign-in popup was closed or blocked."));
            }
          }
        });
      }

      c.tokenClient.requestAccessToken({ prompt: wantConsent ? "consent" : "" });
    });

    return c.inFlight;
  }

  async function apiFetch(url, options = {}) {
    const interactive = options.interactive !== false;
    const kind = options.kind || "health";
    const fetchOpts = { ...options };
    delete fetchOpts.interactive;
    delete fetchOpts.kind;

    const token = await ensureToken(interactive, kind);
    const res = await fetch(url, {
      ...fetchOpts,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...(fetchOpts.headers || {})
      }
    });
    if (res.status === 401) {
      clearToken(kind, false);
    } else if (res.status === 403) {
      clearToken(kind, true);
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
      interactive,
      kind: "health"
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
    const exRes = await apiFetch(`${base}/exercise/dataPoints?page_size=25&filter=${filter}`, {
      interactive,
      kind: "health"
    });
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
      const workoutSteps = Number(ms.steps || 0);
      const exNote = [ex.notes, workoutSteps > 0 ? `${workoutSteps.toLocaleString()} steps in workout` : ""].filter(Boolean).join(" • ") || "Synced from Google Health API";
      items.push({
        id: `gh_ex_${pt.name || idx}`,
        externalId: pt.name || `ghealth_ex_${targetDk}_${idx}`,
        type: ex.displayName || ex.exerciseType || "Exercise Session",
        min: Math.round(durSec / 60),
        cal: Math.round(Number(calVal || 0)),
        steps: 0, // Daily rollup already includes workout steps — avoid double-counting
        dist: distKm,
        hr: hrVal ? Math.round(Number(hrVal)) : 0,
        source: "GOOGLE_HEALTH",
        notes: exNote
      });
    });

    return items;
  }

  function extractCivilDateKey(obj, fallbackDk) {
    if (typeof obj === "string" && /^\d{4}-\d{2}-\d{2}/.test(obj)) return obj.slice(0, 10);
    if (obj && obj.date && obj.date.year) {
      return `${obj.date.year}-${String(obj.date.month).padStart(2, "0")}-${String(obj.date.day).padStart(2, "0")}`;
    }
    if (obj && obj.year && obj.month && obj.day) {
      return `${obj.year}-${String(obj.month).padStart(2, "0")}-${String(obj.day).padStart(2, "0")}`;
    }
    return fallbackDk;
  }

  /**
   * Pulls Google Health API v4 daily rollups (steps, distance, active-energy-burned)
   * and paginated workouts (:list, 25/page) across [startDk, endDk] inclusive.
   */
  async function syncHealthRange(startDk, endDk, opts = {}) {
    const interactive = opts.interactive !== false;
    const base = window.BUJO_CONFIG.HEALTH_BASE_URL;
    const [sy, sm, sd] = startDk.split("-").map(Number);
    const afterEndDk = nextDateStr(endDk);
    const [ey, em, ed] = afterEndDk.split("-").map(Number);
    const byDate = {};
    const dailyByDate = {};

    const ensureDaily = (dk) => {
      if (!dk) return null;
      if (!dailyByDate[dk]) {
        dailyByDate[dk] = { steps: 0, dist: 0, cal: 0, hasSteps: false, hasDist: false, hasCal: false };
      }
      return dailyByDate[dk];
    };

    const push = (dk, item) => {
      if (!dk) return;
      byDate[dk] = byDate[dk] || [];
      byDate[dk].push(item);
    };

    const rollupRangeBody = {
      range: {
        start: { date: { year: sy, month: sm, day: sd } },
        end: { date: { year: ey, month: em, day: ed } }
      },
      windowSizeDays: 1
    };

    // 1. Daily steps rollup (up to 90 days)
    const stepsRes = await apiFetch(`${base}/steps/dataPoints:dailyRollUp`, {
      method: "POST",
      body: JSON.stringify(rollupRangeBody),
      interactive,
      kind: "health"
    });
    (stepsRes.rollupDataPoints || stepsRes.dailyRollupDataPoints || []).forEach((pt) => {
      const count = Number(pt.steps?.countSum ?? pt.countSum ?? 0);
      const dk = extractCivilDateKey(pt.civilStartTime || pt.startTime || pt.interval?.civilStartTime || pt.interval?.startTime, "");
      if (dk && count > 0) {
        const d = ensureDaily(dk);
        d.steps = count;
        d.hasSteps = true;
      }
    });

    // 2. Daily distance rollup (up to 90 days) — non-fatal if unavailable
    try {
      const distRes = await apiFetch(`${base}/distance/dataPoints:dailyRollUp`, {
        method: "POST",
        body: JSON.stringify(rollupRangeBody),
        interactive: false,
        kind: "health"
      });
      (distRes.rollupDataPoints || distRes.dailyRollupDataPoints || []).forEach((pt) => {
        const mm = Number(pt.distance?.millimetersSum ?? 0);
        const meters = mm > 0 ? mm / 1000 : Number(pt.distance?.metersSum ?? 0);
        const dk = extractCivilDateKey(pt.civilStartTime || pt.startTime || pt.interval?.civilStartTime || pt.interval?.startTime, "");
        if (dk && meters > 0) {
          const d = ensureDaily(dk);
          d.dist = Number((meters / 1000).toFixed(2));
          d.hasDist = true;
        }
      });
    } catch (err) {
      console.warn("Daily distance rollup skipped:", err);
    }

    // 3. Daily active energy burned rollup — non-fatal if unavailable
    try {
      const calRes = await apiFetch(`${base}/active-energy-burned/dataPoints:dailyRollUp`, {
        method: "POST",
        body: JSON.stringify(rollupRangeBody),
        interactive: false,
        kind: "health"
      });
      (calRes.rollupDataPoints || calRes.dailyRollupDataPoints || []).forEach((pt) => {
        const kcal = Number(pt.activeEnergyBurned?.kcalSum ?? 0);
        const dk = extractCivilDateKey(pt.civilStartTime || pt.startTime || pt.interval?.civilStartTime || pt.interval?.startTime, "");
        if (dk && kcal > 0) {
          const d = ensureDaily(dk);
          d.cal = Math.round(kcal);
          d.hasCal = true;
        }
      });
    } catch (err) {
      console.warn("Daily active calories rollup skipped:", err);
    }

    // Emit one daily summary row per day that has rollup data
    Object.keys(dailyByDate).forEach((dk) => {
      const d = dailyByDate[dk];
      if (d.steps > 0 || d.dist > 0 || d.cal > 0) {
        push(dk, {
          id: `gh_steps_${dk}`,
          externalId: `ghealth_rollup_steps_${dk}`,
          type: "Daily Activity (Google Health)",
          min: 0,
          cal: d.cal,
          steps: d.steps,
          dist: d.dist,
          hr: 0,
          source: "GOOGLE_HEALTH",
          notes: "Daily rollup from Google Health API"
        });
      }
    });

    // 4. Exercise sessions across entire range (paginated, 25/page max in v4)
    const filter = encodeURIComponent(
      `exercise.interval.civil_start_time >= "${startDk}T00:00:00" AND exercise.interval.civil_start_time < "${afterEndDk}T00:00:00"`
    );
    let pageToken = "";
    let exIdx = 0;
    for (let page = 0; page < 10; page++) {
      const qs = `page_size=25&filter=${filter}${pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : ""}`;
      const exRes = await apiFetch(`${base}/exercise/dataPoints?${qs}`, {
        interactive: false,
        kind: "health"
      });
      const exPoints = exRes.dataPoints || [];
      exPoints.forEach((pt) => {
        const ex = pt.exercise || {};
        const ms = ex.metricsSummary || {};
        const dk = extractCivilDateKey(ex.interval?.civilStartTime || pt.civilStartTime || ex.interval?.startTime, "");
        if (!dk) return;
        const dRollup = dailyByDate[dk];
        let durSec = Number(String(ex.activeDuration || "").replace("s", "") || 0);
        if (!durSec && ex.interval?.startTime && ex.interval?.endTime) {
          const diff = (Date.parse(ex.interval.endTime) - Date.parse(ex.interval.startTime)) / 1000;
          if (diff > 0) durSec = diff;
        }
        const distKm = ms.distanceMillimeters != null
          ? Number((Number(ms.distanceMillimeters) / 1e6).toFixed(2))
          : Number(((ex.distance?.meters || 0) / 1000).toFixed(2));
        const calVal = Math.round(Number(ms.caloriesKcal ?? ex.energyBurned?.kilocalories ?? 0));
        const hrVal = ms.averageHeartRateBeatsPerMinute ?? ex.averageHeartRateBpm ?? 0;
        const workoutSteps = Number(ms.steps || 0);
        const notesParts = [];
        if (ex.notes) notesParts.push(ex.notes);
        if (workoutSteps > 0) notesParts.push(`${workoutSteps.toLocaleString()} steps`);
        if (dRollup?.hasDist && distKm > 0) notesParts.push(`${distKm} km`);
        if (dRollup?.hasCal && calVal > 0) notesParts.push(`${calVal} kcal`);
        push(dk, {
          id: `gh_ex_${pt.name || `${dk}_${exIdx}`}`,
          externalId: pt.name || `ghealth_ex_${dk}_${exIdx}`,
          type: ex.displayName || ex.exerciseType || "Exercise Session",
          min: Math.round(durSec / 60),
          cal: dRollup?.hasCal ? 0 : calVal,
          steps: 0, // Daily rollup already includes workout steps — avoid double-counting
          dist: dRollup?.hasDist ? 0 : distKm,
          hr: hrVal ? Math.round(Number(hrVal)) : 0,
          source: "GOOGLE_HEALTH",
          notes: notesParts.join(" • ") || "Synced from Google Health API"
        });
        exIdx++;
      });
      pageToken = exRes.nextPageToken || "";
      if (!pageToken || !exPoints.length) break;
    }

    return byDate;
  }

  function chunkDateRange(startDk, endDk, maxDays = 14) {
    const chunks = [];
    const [sy, sm, sd] = startDk.split("-").map(Number);
    const [ey, em, ed] = endDk.split("-").map(Number);
    let cur = new Date(sy, sm - 1, sd);
    const end = new Date(ey, em - 1, ed);
    const fmt = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    while (cur <= end) {
      const cEnd = new Date(cur.getFullYear(), cur.getMonth(), cur.getDate() + maxDays - 1);
      const actualEnd = cEnd <= end ? cEnd : end;
      chunks.push([fmt(cur), fmt(actualEnd)]);
      cur = new Date(actualEnd.getFullYear(), actualEnd.getMonth(), actualEnd.getDate() + 1);
    }
    return chunks;
  }

  /**
   * Pulls all 6 daily Health Trends metrics from Google Health API v4 across [startDk, endDk]:
   * steps, cal (total kcal/day), hr (1-day avg bpm), rhr (resting bpm), sleep (hours), weight (lb/kg).
   */
  async function syncDailyHealthMetrics(startDk, endDk, opts = {}) {
    const interactive = opts.interactive !== false;
    const weightUnit = opts.weightUnit === "kg" ? "kg" : "lb";
    const base = window.BUJO_CONFIG.HEALTH_BASE_URL;
    const afterEndDk = nextDateStr(endDk);
    const metrics = { steps: {}, cal: {}, hr: {}, rhr: {}, sleep: {}, weight: {} };
    const warnings = [];

    const makeBody = (sDk, eDk) => {
      const [sy, sm, sd] = sDk.split("-").map(Number);
      const ae = nextDateStr(eDk);
      const [ey, em, ed] = ae.split("-").map(Number);
      return {
        range: {
          start: { date: { year: sy, month: sm, day: sd } },
          end: { date: { year: ey, month: em, day: ed } }
        },
        windowSizeDays: 1
      };
    };

    // Ensure health token once up front (interactive if requested)
    await ensureToken(interactive, "health");

    // 1. Steps per day (up to 90 days)
    try {
      const stepsRes = await apiFetch(`${base}/steps/dataPoints:dailyRollUp`, {
        method: "POST",
        body: JSON.stringify(makeBody(startDk, endDk)),
        interactive: false,
        kind: "health"
      });
      (stepsRes.rollupDataPoints || []).forEach((pt) => {
        const dk = extractCivilDateKey(pt.civilStartTime || pt.startTime, "");
        const count = Number(pt.steps?.countSum ?? pt.countSum ?? 0);
        if (dk && count > 0) metrics.steps[dk] = Math.round(count);
      });
    } catch (err) {
      warnings.push("steps");
      console.warn("Steps dailyRollUp failed:", err);
    }

    // 2. Calories burned per day (total-calories, max 14 days/request; fallback to active-energy-burned)
    try {
      const chunks = chunkDateRange(startDk, endDk, 14);
      for (const [cs, ce] of chunks) {
        const calRes = await apiFetch(`${base}/total-calories/dataPoints:dailyRollUp`, {
          method: "POST",
          body: JSON.stringify(makeBody(cs, ce)),
          interactive: false,
          kind: "health"
        });
        (calRes.rollupDataPoints || []).forEach((pt) => {
          const dk = extractCivilDateKey(pt.civilStartTime || pt.startTime, "");
          const kcal = Number(pt.totalCalories?.kcalSum ?? 0);
          if (dk && kcal > 0) metrics.cal[dk] = Math.round(kcal);
        });
      }
    } catch (err) {
      try {
        const calRes = await apiFetch(`${base}/active-energy-burned/dataPoints:dailyRollUp`, {
          method: "POST",
          body: JSON.stringify(makeBody(startDk, endDk)),
          interactive: false,
          kind: "health"
        });
        (calRes.rollupDataPoints || []).forEach((pt) => {
          const dk = extractCivilDateKey(pt.civilStartTime || pt.startTime, "");
          const kcal = Number(pt.activeEnergyBurned?.kcalSum ?? 0);
          if (dk && kcal > 0) metrics.cal[dk] = Math.round(kcal);
        });
      } catch (err2) {
        warnings.push("calories");
        console.warn("Calories dailyRollUp failed:", err, err2);
      }
    }

    // 3. Heart rate averaged over 1 day (max 14 days/request)
    try {
      const chunks = chunkDateRange(startDk, endDk, 14);
      for (const [cs, ce] of chunks) {
        const hrRes = await apiFetch(`${base}/heart-rate/dataPoints:dailyRollUp`, {
          method: "POST",
          body: JSON.stringify(makeBody(cs, ce)),
          interactive: false,
          kind: "health"
        });
        (hrRes.rollupDataPoints || []).forEach((pt) => {
          const dk = extractCivilDateKey(pt.civilStartTime || pt.startTime, "");
          const hrObj = pt.heartRate || {};
          const avg = Number(hrObj.beatsPerMinuteAvg ?? hrObj.beatsPerMinuteMean ?? hrObj.averageBeatsPerMinute ?? 0);
          if (dk && avg > 0) metrics.hr[dk] = Math.round(avg);
        });
      }
    } catch (err) {
      warnings.push("heart rate");
      console.warn("Heart rate dailyRollUp failed:", err);
    }

    // 4. Resting heart rate (daily-resting-heart-rate)
    try {
      const rFilter = encodeURIComponent(`daily_resting_heart_rate.date >= "${startDk}" AND daily_resting_heart_rate.date < "${afterEndDk}"`);
      const rhrRes = await apiFetch(`${base}/daily-resting-heart-rate/dataPoints:reconcile?page_size=100&filter=${rFilter}`, {
        interactive: false,
        kind: "health"
      });
      (rhrRes.dataPoints || []).forEach((pt) => {
        const rhr = pt.dailyRestingHeartRate || {};
        const dk = extractCivilDateKey(rhr.date || pt.civilStartTime, "");
        const bpm = Number(rhr.beatsPerMinute ?? 0);
        if (dk && bpm > 0) metrics.rhr[dk] = Math.round(bpm);
      });
    } catch (err) {
      warnings.push("resting HR");
      console.warn("Resting HR failed:", err);
    }

    // 5. Sleep duration (hours, paginated 25/page, filtered by civil_end_time)
    try {
      const sFilter = encodeURIComponent(
        `sleep.interval.civil_end_time >= "${startDk}T00:00:00" AND sleep.interval.civil_end_time < "${afterEndDk}T00:00:00"`
      );
      const sleepMinsByDk = {};
      let pageToken = "";
      for (let page = 0; page < 10; page++) {
        const qs = `page_size=25&filter=${sFilter}${pageToken ? `&page_token=${encodeURIComponent(pageToken)}` : ""}`;
        const slRes = await apiFetch(`${base}/sleep/dataPoints:reconcile?${qs}`, {
          interactive: false,
          kind: "health"
        });
        const pts = slRes.dataPoints || [];
        pts.forEach((pt) => {
          const sl = pt.sleep || {};
          const dk = extractCivilDateKey(sl.interval?.civilEndTime || sl.interval?.endTime, "");
          let mins = Number(sl.summary?.minutesAsleep ?? sl.summary?.minutesInSleepPeriod ?? 0);
          if (!mins && sl.interval?.startTime && sl.interval?.endTime) {
            const diffMin = (Date.parse(sl.interval.endTime) - Date.parse(sl.interval.startTime)) / 60000;
            if (diffMin > 0) mins = diffMin;
          }
          if (dk && mins > 0) {
            sleepMinsByDk[dk] = (sleepMinsByDk[dk] || 0) + mins;
          }
        });
        pageToken = slRes.nextPageToken || "";
        if (!pageToken || !pts.length) break;
      }
      Object.keys(sleepMinsByDk).forEach((dk) => {
        metrics.sleep[dk] = Number((sleepMinsByDk[dk] / 60).toFixed(2));
      });
    } catch (err) {
      warnings.push("sleep");
      console.warn("Sleep fetch failed:", err);
    }

    // 6. Weight (weightGrams -> lb or kg)
    try {
      const wFilter = encodeURIComponent(
        `weight.sample_time.civil_time >= "${startDk}T00:00:00" AND weight.sample_time.civil_time < "${afterEndDk}T00:00:00"`
      );
      const wRes = await apiFetch(`${base}/weight/dataPoints?page_size=100&filter=${wFilter}`, {
        interactive: false,
        kind: "health"
      });
      (wRes.dataPoints || []).forEach((pt) => {
        const w = pt.weight || {};
        const dk = extractCivilDateKey(w.sampleTime?.civilTime || w.sampleTime?.physicalTime, "");
        const grams = Number(w.weightGrams ?? 0);
        if (dk && grams > 0) {
          const val = weightUnit === "kg" ? grams / 1000 : grams / 453.59237;
          metrics.weight[dk] = Number(val.toFixed(1));
        }
      });
    } catch (err) {
      warnings.push("weight");
      console.warn("Weight fetch failed:", err);
    }

    return { metrics, warnings };
  }

  /**
   * Google Drive REST API v3 backup & restore inside private appDataFolder.
   */
  async function findBackupFileId(interactive = true) {
    const q = encodeURIComponent(`name = '${window.BUJO_CONFIG.DRIVE_BACKUP_FILE}' and 'appDataFolder' in parents and trashed = false`);
    const res = await apiFetch(
      `https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&q=${q}&orderBy=modifiedTime%20desc&fields=files(id,name,modifiedTime)`,
      { interactive, kind: "drive" }
    );
    return (res.files && res.files.length) ? res.files[0].id : null;
  }

  async function _backupToDriveOnce(jsonObj, interactive = true) {
    const token = await ensureToken(interactive, "drive");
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
    if (res.status === 401) clearToken("drive", false);
    else if (res.status === 403) clearToken("drive", true);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(formatApiError(res.status, txt));
    }
    return res.json();
  }

  function backupToDrive(jsonObj, opts = {}) {
    const interactive = opts.interactive !== false;
    const run = backupQueue.then(() => _backupToDriveOnce(jsonObj, interactive));
    backupQueue = run.catch(() => {});
    return run;
  }

  async function restoreFromDrive(opts = {}) {
    const interactive = opts.interactive !== false;
    const token = await ensureToken(interactive, "drive");
    const fileId = await findBackupFileId(interactive);
    if (!fileId) throw new Error("No backup found in Google Drive yet.");
    const res = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (res.status === 401) clearToken("drive", false);
    else if (res.status === 403) clearToken("drive", true);
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(formatApiError(res.status, txt));
    }
    return res.json();
  }

  window.BuJoCloud = {
    hasClientId,
    hasActiveToken,
    clearToken,
    ensureToken,
    syncHealthForDate,
    syncHealthRange,
    syncDailyHealthMetrics,
    backupToDrive,
    restoreFromDrive
  };
})();
