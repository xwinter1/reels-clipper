# Reels Clipper

A browser-based web app for finding copyright-free music from the 1800s to the 1950s, loading tracks from your computer or Google Drive, trimming 30-second MP3 clips with automatic fades, and saving clips back to Google Drive (`Reels Clips`).

## Features

- **In-browser audio trimmer:** Load local audio (`MP3`, `WAV`, `M4A`, `OGG`, `FLAC`, `AAC`), Google Drive tracks, search results, or direct HTTPS audio URLs.
- **30-second window & preview:** Set the exact start time via slider and number input, and preview the 30-second clip window before exporting. Shorter tracks use the full duration with proportionally scaled fades.
- **192 kbps MP3 export:** Powered by `@ffmpeg/ffmpeg` and the single-threaded `@ffmpeg/core` served from `public/ffmpeg/` (no cross-origin isolation headers required), with 1s fade-in and 2s fade-out.
- **Google Drive integration:** Sign in with Google Identity Services (`drive.file` scope only, token kept in memory), multi-select audio via Google Picker, and save finished MP3s (`{decade} - {title} - {start}s.mp3`) into a `Reels Clips` folder with source and license in the file description.
- **Music search (`/search`):** Search Wikimedia Commons, Openverse (`CC0` and Public Domain Mark), Internet Archive, and OKFN Blog (unverified) by decade (1800s–1950s) and/or title/composer, with separate Composed and Recorded years and a streaming CORS fallback proxy (`/api/audio-proxy`).

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` (never commit `.env.local`) and fill in your Google Cloud values:
   ```env
   NEXT_PUBLIC_GOOGLE_CLIENT_ID=
   NEXT_PUBLIC_GOOGLE_API_KEY=
   NEXT_PUBLIC_GOOGLE_APP_ID=
   ```
   In Google Cloud Console:
   - Enable **Google Drive API** and **Google Picker API**.
   - Configure the OAuth consent screen and add your Google account(s) under **Test users**.
   - Create an OAuth Web Client ID with `http://localhost:3000` in **Authorized JavaScript origins**.
   - Create an API key restricted to `http://localhost:3000/*` and **Google Picker API**.
   - Set `NEXT_PUBLIC_GOOGLE_APP_ID` to your Google Cloud **Project Number**.
3. Run the development server:
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000).

## Verification

```bash
npx tsc --noEmit
npm run lint
npm run build
```
