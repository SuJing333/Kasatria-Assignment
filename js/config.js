// ---------------------------------------------------------------------------
// Google project / Sheet settings. No API key or client secret is needed:
// the signed-in user's OAuth access token is used to read the Sheet.
// (OAuth Client IDs are public by design.)
// ---------------------------------------------------------------------------
export const CONFIG = {
  // Google Cloud Console → APIs & Services → Credentials → OAuth 2.0 Client ID (Web application)
  CLIENT_ID: '752990182258-t1voe9lo9c86krhl1nq4te86b1a0tf3r.apps.googleusercontent.com',

  // From the sheet URL: https://docs.google.com/spreadsheets/d/<SHEET_ID>/edit
  SHEET_ID: '1dCntw8PiOcLp3fgd6L1_9IkccntcLw4ykYcG51NvZH8',

  // No sheet name = first tab. Columns: Name, Photo, Age, Country, Interest, Net Worth
  RANGE: 'A1:F',

  // Permissions requested at sign-in.
  SCOPES: 'openid email profile https://www.googleapis.com/auth/spreadsheets.readonly',
};
