# BuJo Habits PWA — Hosting, Google Health API & Drive Backup Setup

## Step 1: Host the App on HTTPS (Free, ~3 minutes)
Pick either option:

### Option A: GitHub Pages
1. Create a new repository on GitHub (e.g., `bujo-habits`).
2. Upload all files from this folder (`index.html`, `config.js`, `google-sync.js`, `manifest.json`, `sw.js`, `icon.svg`).
3. Go to **Settings → Pages → Build and deployment → Source: Deploy from a branch (`main` / root)**.
4. Your live HTTPS URL will be: `https://<your-username>.github.io/bujo-habits/`

### Option B: Netlify Drop (Fastest)
1. Go to `https://app.netlify.com/drop` and drag-and-drop this unzipped folder.
2. Copy your assigned `https://<site>.netlify.app` URL.

## Step 2: Create a Google Cloud Project
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a new project (e.g., `bujo-habits`).
2. Go to **APIs & Services → Library** and enable:
   - **Google Health API**
   - **Google Drive API**
3. Go to **APIs & Services → OAuth consent screen**:
   - Choose **External** (Testing mode).
   - Fill in App Name (`BuJo Habits`), your support email, and developer contact email.
   - Under **Data Access / Scopes**, add:
     - `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly`
     - `https://www.googleapis.com/auth/drive.appdata`
   - Under **Test users**, add **both your personal Gmail account and your husband's personal Gmail account**.
     *(Note: The Google Health mobile app only supports personal Google accounts, not Workspace accounts.)*

## Step 3: Create Your Web OAuth Client ID
1. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**.
2. Application type: **Web application**.
3. Under **Authorized JavaScript origins**, add your hosted HTTPS origin (without a trailing slash), e.g.:
   - `https://<your-username>.github.io`
   - *(Optional for local testing)* `http://localhost:8080`
4. Copy the generated **Client ID** (`....apps.googleusercontent.com`).

## Step 4: Connect Your PWA
1. Open `config.js` and paste your Client ID into `GOOGLE_CLIENT_ID: "..."`.
2. Re-upload `config.js` to GitHub Pages / Netlify.
3. Open your live HTTPS URL on your **Pixel** and your husband's **Samsung**:
   - Chrome menu → **Add to Home screen** / **Install app**.
   - Each phone signs in with **its own** Google account—data stays completely personal.
   - Tapping the sync button on **Exercise** now calls the live **Google Health API (`v4`)** (`steps:dailyRollUp` and `exercise:list`) instead of Demo Sync!
   - **Settings → Back up to Google Drive** saves `bujo-habits-backup.json` privately in each person's Drive `appDataFolder`.

## Good-to-Know Tips
- **Do not enable `include_granted_scopes`** (already set to `false` in `google-sync.js`). Mixing legacy Google Fit scopes with Google Health scopes can cause 403 errors.
- **Testing mode tokens:** While in unverified Testing mode, Google periodically asks you to re-consent when tokens expire. That's completely normal for a private 2-person app and avoids the full public security review.
