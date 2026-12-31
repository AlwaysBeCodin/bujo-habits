# BuJo Habits — Dark Mildliner Daily Journal (PWA)

A personal, dark-mode **Bullet Journal (BuJo) Habit Tracker** built as an installable Progressive Web App (PWA) with a Zebra Mildliner aesthetic, seasonal artwork, live **Google Health API (`v4`)** sync, and private **Google Drive** backup.

**Live App:** [https://alwaysbecodin.github.io/bujo-habits/](https://alwaysbecodin.github.io/bujo-habits/)

---

## Features

### 1. Ornate Seasonal Masthead & Art Library
- **Merged seasonal masthead:** Features the floating lotus-journal emblem, shimmering serif wordmark, calligraphy subtitle, and the active month's seasonal doodle banner (`doodles/01.jpg`–`12.jpg`).
- **6 rotating washi-tape sticker styles:** Auto-rotates daily across *Botanical Gold*, *Starry Midnight*, *Pastel Gingham*, *Sage Ribbon*, *Lavender Lace*, and *Blush Floral* — **tap the washi strip anytime** to cycle styles live.
- **Special-day thematic logo:** Automatically displays festive corner badges, halos, and particles on holidays (New Year, Valentine's Day, Equinox/Solstice, Earth Day, Halloween, Christmas), plus a preview picker in **Settings & Backup**.
- **8-theme habit art library (`art/`):** *Spirit*, *Active*, *Calm*, *Fresh*, *Creative*, *Nature*, *Focus*, and *Home* with smart auto-matching by habit name/emoji or manual selection in a 3×3 picker.
- **Thoughtful seasonal calendar frames:** Purpose-built border art (`cal-winter.jpg`, `cal-spring.jpg`, `cal-summer.jpg`, `cal-autumn.jpg`) keeps calendar dates crisp and legible over ambient dark dot-grid paper (`bg-journal.jpg`).

### 2. Habits & Calendar Tabs
- **Habits tab:**
  - Hero greeting card with live SVG daily progress ring.
  - Supports **Yes/No** habits (one-tap check) and **Detailed** habits (multiple entries per day: activity type, duration, calories, steps, distance, avg HR, notes).
  - Drag-and-drop & arrow reordering (`Edit` mode), quick-add templates, emoji picker, planned rest days, monthly Grace/Freeze day (1/habit/month to protect streaks), 5-day streak golden stars (`★`), sparkle animations, and optional haptics/evening reminders.
  - Daily gratitude/reflection note.
- **Habit Detail view:** Tap any habit row to open its dedicated monthly calendar with glowing Mildliner ink-wash markers, activity log sheet, and Google Health sync button.
- **Calendar tab (`Month | Year | Events`):**
  - **Month:** Unified frosted-glass calendar with Mildliner habit dots + Day Breakdown panel with quick toggles, inline logs, and per-day notes.
  - **Year:** 12-month mini dot heatmaps with seasonal legend strip.
  - **Events:** One-off calendar events (appointments, birthdays, travel, errands, notes) shown as `◆` diamond markers on dates — **stored separately and never counted toward habit streaks or analytics.**

### 3. Analytics & Health Metric Trends
- **Summary tiles:** Month completion %, Best Streak, Activity totals, and Freezes Left.
- **Health & Metrics Trend chart:** Interactive inline SVG chart plotting **Steps**, **Minutes**, **Calories**, **Distance (km)**, **Avg HR (bpm)**, or **Weight** (`lb`/`kg`) on the Y-axis against dates on the X-axis across **`14D`**, **Current Month**, or **`30D`**.
- **Detailed breakdown (`More stats`):** Per-habit Mildliner bar charts, daily dot strips, and a **By Day of Week** bar chart highlighting your strongest day.

### 4. Cloud Sync, Backup & Privacy
- **Single-user per device:** Each phone signs in with its own Google Account and stores data privately in its own browser `localStorage` and hidden Google Drive `appDataFolder`.
- **Google Health API (`v4`):** Syncs Fitbit / Google Health steps and workout sessions into Health-linked Detailed habits without creating duplicates.
- **"Feels automatic" sync:** While your Google OAuth access token is active in memory (~1 hour per session), changes auto-back up to Drive (debounced 4s) and Health auto-syncs on app load/return (throttled to every 10 minutes).
- **Offline export/import:** Full JSON backup/restore and CSV summary export in **Settings & Backup**.

---

## Installing as a PWA on Your Phone

- **Android (Pixel / Samsung — Chrome):** Open the live HTTPS URL → tap **`⋮` menu** → **Add to Home screen / Install app**.
- **iPhone / iPad (Safari):** Open the live HTTPS URL → tap **Share** → **Add to Home Screen**.

*(Note: Opening `index.html` directly via `file://` works for visual previewing, while Google Health sync, Drive backup, and offline Service Worker caching require the HTTPS GitHub Pages site.)*

---

## Project Structure

```text
bujo-habits/
├── index.html            # Complete single-file PWA UI, styles, charts & state
├── config.js             # Google OAuth client ID, scopes & Health API endpoints
├── google-sync.js        # Google Identity Services + Health API v4 + Drive v3 helper
├── manifest.json         # PWA manifest
├── sw.js                 # Network-first Service Worker (offline caching)
├── icon-192.png          # Lotus-journal app icon (192×192)
├── icon-512.png          # Lotus-journal app icon (512×512)
├── apple-touch-icon.png  # iOS home screen icon
├── doodles/01.jpg–12.jpg # 12 monthly seasonal BuJo doodle banners
└── art/                  # Ambient backdrop, hero, 8 habit themes & 4 seasonal calendar frames
```

---

## Local Development & Deploying

No build step is required. Edit `index.html` and bump the `CACHE` version in `sw.js` whenever assets or UI change so installed PWAs pick up updates right away.

```powershell
cd C:\xMyData\codes\bujo-habits
git add .
git commit -m "Describe your change"
git push
```

GitHub Pages automatically publishes updates from `main` to `https://alwaysbecodin.github.io/bujo-habits/`.
