# TikTok Draft Builder

Local web app for preparing TikTok photo slideshow uploads from laptop images.

This targets TikTok's official Content Posting API with:

- `post_mode: "MEDIA_UPLOAD"`
- `media_type: "PHOTO"`
- `source: "PULL_FROM_URL"`
- OAuth scope `video.upload`

The result is intended to appear in TikTok's upload/inbox flow so you can finish edits in TikTok.

## Setup

1. Create a TikTok developer app and enable Login Kit plus Content Posting API upload access.
2. Add this redirect URI to the TikTok app:

```text
http://localhost:8787/api/tiktok/oauth/callback
```

3. Copy the environment template:

```bash
cp .env.example .env
```

4. Fill in:

```text
TIKTOK_CLIENT_KEY=
TIKTOK_CLIENT_SECRET=
PUBLIC_BASE_URL=
```

`PUBLIC_BASE_URL` must be a public URL where TikTok can fetch the uploaded images, and it must match a URL prefix/domain verified in the TikTok developer app. Localhost URLs will not work for TikTok media fetches.

5. Run the app:

```bash
npm run dev
```

Open `http://localhost:5173`.

## Workflow

1. Connect TikTok.
2. Select images from the laptop.
3. Reorder slides and choose the cover.
4. Confirm each slide has a public URL.
5. Add title, caption, and music preference.
6. Click **Send to TikTok Inbox**.

## Notes

- TikTok photo posts require 2 to 35 images.
- Uploaded laptop images are stored in `uploads/`.
- OAuth tokens are stored locally in `.data/tiktok-token.json`.
- On Railway, set `STORAGE_DIR` to the mounted volume path so uploads and OAuth tokens survive redeploys.
- This app does not bypass TikTok review, scopes, URL verification, rate limits, or account eligibility checks.
- If TikTok rejects the request, the app shows the API error returned by TikTok.
