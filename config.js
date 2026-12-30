// Paste your Google Cloud Web OAuth 2.0 Client ID below once created.
// Leave empty ("") to keep using Demo Sync while testing locally.
window.BUJO_CONFIG = {
  GOOGLE_CLIENT_ID: "430957978583-j6ib04bdq9lit11aer1ndu3rkaagcrc7.apps.googleusercontent.com",
  // Exact scopes needed (do NOT add legacy Google Fit scopes)
  SCOPES: [
    "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly",
    "https://www.googleapis.com/auth/drive.appdata"
  ].join(" "),
  HEALTH_BASE_URL: "https://health.googleapis.com/v4/users/me/dataTypes",
  DRIVE_BACKUP_FILE: "bujo-habits-backup.json"
};
