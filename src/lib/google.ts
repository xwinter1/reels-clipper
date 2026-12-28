"use client";

export interface DrivePickedFile {
  id: string;
  name: string;
  mimeType: string;
  url?: string;
}

export interface DriveTokenSession {
  accessToken: string;
  expiresAt: number;
}

export class DriveAuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DriveAuthError";
  }
}

export class GoogleActionCancelledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoogleActionCancelledError";
  }
}

const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const GIS_SCRIPT_URL = "https://accounts.google.com/gsi/client";
const GAPI_SCRIPT_URL = "https://apis.google.com/js/api.js";

const AUDIO_MIME_TYPES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/aac",
  "audio/ogg",
  "audio/flac",
  "audio/x-flac",
  "audio/webm",
].join(",");

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

interface GisError {
  type?: string;
  message?: string;
}

interface TokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string }) => void;
}

interface PickerDoc {
  id?: string;
  name?: string;
  mimeType?: string;
  url?: string;
}

interface PickerCallbackData {
  action?: string;
  docs?: PickerDoc[];
}

interface GoogleNamespace {
  accounts?: {
    oauth2?: {
      initTokenClient: (config: {
        client_id: string;
        scope: string;
        callback: (response: TokenResponse) => void;
        error_callback?: (error: GisError) => void;
      }) => TokenClient;
      revoke?: (token: string, done?: () => void) => void;
    };
  };
  picker?: {
    Action: { PICKED: string; CANCEL: string };
    Feature: { MULTISELECT_ENABLED: string };
    ViewId: { DOCS: string };
    DocsView: new (viewId?: string) => {
      setIncludeFolders: (include: boolean) => unknown;
      setMimeTypes: (mimeTypes: string) => unknown;
    };
    PickerBuilder: new () => {
      setAppId: (appId: string) => unknown;
      setDeveloperKey: (apiKey: string) => unknown;
      setOAuthToken: (token: string) => unknown;
      addView: (view: unknown) => unknown;
      enableFeature: (feature: string) => unknown;
      setCallback: (cb: (data: PickerCallbackData) => void) => unknown;
      setTitle: (title: string) => unknown;
      build: () => { setVisible: (visible: boolean) => void };
    };
  };
}

interface GapiNamespace {
  load: (
    libraries: string,
    options:
      | {
          callback: () => void;
          onerror?: () => void;
          timeout?: number;
          ontimeout?: () => void;
        }
      | (() => void),
  ) => void;
}

function getWindowGoogle(): GoogleNamespace | undefined {
  return (window as unknown as { google?: GoogleNamespace }).google;
}

function getWindowGapi(): GapiNamespace | undefined {
  return (window as unknown as { gapi?: GapiNamespace }).gapi;
}

let gisLoadPromise: Promise<void> | null = null;
let gapiPickerLoadPromise: Promise<void> | null = null;

function loadExternalScript(src: string, id: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof document === "undefined") {
      reject(new Error("Browser environment required."));
      return;
    }

    const existing = document.getElementById(id) as HTMLScriptElement | null;
    if (existing?.dataset.loaded === "true") {
      resolve();
      return;
    }
    if (existing) {
      existing.remove();
    }

    const script = document.createElement("script");
    script.id = id;
    script.src = src;
    script.async = true;
    script.defer = true;

    const timer = window.setTimeout(() => {
      script.remove();
      reject(new Error(`Timed out loading ${src}. Check your internet connection.`));
    }, 15000);

    script.onload = () => {
      window.clearTimeout(timer);
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      script.remove();
      reject(new Error(`Could not load ${src}. Check your internet connection.`));
    };

    document.head.appendChild(script);
  });
}

async function ensureGisLoaded(): Promise<void> {
  if (getWindowGoogle()?.accounts?.oauth2) return;
  if (!gisLoadPromise) {
    gisLoadPromise = loadExternalScript(GIS_SCRIPT_URL, "google-gis-script").catch(
      (err) => {
        gisLoadPromise = null;
        throw err;
      },
    );
  }
  await gisLoadPromise;
  if (!getWindowGoogle()?.accounts?.oauth2) {
    gisLoadPromise = null;
    throw new Error("Google Identity Services failed to initialize.");
  }
}

async function ensurePickerLoaded(): Promise<void> {
  if (getWindowGoogle()?.picker) return;
  if (!gapiPickerLoadPromise) {
    gapiPickerLoadPromise = (async () => {
      if (!getWindowGapi()) {
        await loadExternalScript(GAPI_SCRIPT_URL, "google-gapi-script");
      }
      const gapi = getWindowGapi();
      if (!gapi) {
        throw new Error("Google API loader failed to initialize.");
      }
      await new Promise<void>((resolve, reject) => {
        gapi.load("picker", {
          callback: resolve,
          onerror: () => reject(new Error("Failed to load Google Picker library.")),
          timeout: 15000,
          ontimeout: () => reject(new Error("Timed out loading Google Picker library.")),
        });
      });
    })().catch((err) => {
      gapiPickerLoadPromise = null;
      throw err;
    });
  }
  await gapiPickerLoadPromise;
  if (!getWindowGoogle()?.picker) {
    gapiPickerLoadPromise = null;
    throw new Error("Google Picker API is unavailable.");
  }
}

export function getGoogleConfig() {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim() ?? "";
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_API_KEY?.trim() ?? "";
  const appId = process.env.NEXT_PUBLIC_GOOGLE_APP_ID?.trim() ?? "";
  return {
    clientId,
    apiKey,
    appId,
    isConfigured: Boolean(clientId && apiKey && appId),
  };
}

export function isSessionValid(session: DriveTokenSession | null): boolean {
  if (!session) return false;
  // Refresh 60 seconds early so API calls don't fail mid-flight.
  return Date.now() < session.expiresAt - 60_000;
}

/**
 * Runs Google Identity Services OAuth 2.0 token flow with `drive.file` scope only.
 * Keeps token in memory only.
 */
export async function signInWithGoogleDrive(
  clientId: string,
): Promise<DriveTokenSession> {
  if (!clientId) {
    throw new Error("Missing NEXT_PUBLIC_GOOGLE_CLIENT_ID in environment.");
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("You appear to be offline. Reconnect to sign in with Google.");
  }

  await ensureGisLoaded();
  const oauth2 = getWindowGoogle()?.accounts?.oauth2;
  if (!oauth2) {
    throw new Error("Google Identity Services is unavailable.");
  }

  return new Promise<DriveTokenSession>((resolve, reject) => {
    let settled = false;

    const tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_FILE_SCOPE,
      callback: (response) => {
        if (settled) return;
        settled = true;

        if (response.error) {
          if (response.error === "access_denied") {
            reject(
              new GoogleActionCancelledError(
                "Google sign-in was cancelled or permission was denied.",
              ),
            );
            return;
          }
          reject(
            new Error(
              response.error_description ||
                `Google sign-in error (${response.error}).`,
            ),
          );
          return;
        }

        if (!response.access_token) {
          reject(new Error("Google sign-in did not return an access token."));
          return;
        }

        const expiresInSec = Number(response.expires_in) || 3600;
        resolve({
          accessToken: response.access_token,
          expiresAt: Date.now() + expiresInSec * 1000,
        });
      },
      error_callback: (err) => {
        if (settled) return;
        settled = true;

        if (err.type === "popup_closed") {
          reject(new GoogleActionCancelledError("Google sign-in popup was closed."));
          return;
        }
        if (err.type === "popup_failed_to_open") {
          reject(
            new Error(
              "The Google sign-in popup was blocked by your browser. Allow popups for this site and try again.",
            ),
          );
          return;
        }
        reject(new Error(err.message || "Google sign-in failed."));
      },
    });

    tokenClient.requestAccessToken();
  });
}

export function revokeGoogleDriveToken(accessToken: string): void {
  const oauth2 = getWindowGoogle()?.accounts?.oauth2;
  if (oauth2?.revoke && accessToken) {
    oauth2.revoke(accessToken);
  }
}

/**
 * Opens Google Picker filtered to audio files with multi-select enabled
 * and `setAppId` configured so the app receives `drive.file` access.
 */
export async function pickDriveAudioFiles(params: {
  apiKey: string;
  appId: string;
  accessToken: string;
}): Promise<DrivePickedFile[]> {
  const { apiKey, appId, accessToken } = params;
  if (!apiKey || !appId) {
    throw new Error("Missing Google Picker API key or App ID (project number).");
  }
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("You appear to be offline. Reconnect to open Google Picker.");
  }

  await ensurePickerLoaded();
  const pickerNs = getWindowGoogle()?.picker;
  if (!pickerNs) {
    throw new Error("Google Picker failed to load.");
  }

  return new Promise<DrivePickedFile[]>((resolve, reject) => {
    const view = new pickerNs.DocsView(pickerNs.ViewId.DOCS);
    view.setIncludeFolders(true);
    view.setMimeTypes(AUDIO_MIME_TYPES);

    const builder = new pickerNs.PickerBuilder();
    builder.setAppId(appId);
    builder.setDeveloperKey(apiKey);
    builder.setOAuthToken(accessToken);
    builder.addView(view);
    builder.enableFeature(pickerNs.Feature.MULTISELECT_ENABLED);
    builder.setTitle("Select audio files from Google Drive");
    builder.setCallback((data) => {
      if (data.action === pickerNs.Action.CANCEL) {
        reject(new GoogleActionCancelledError("Google Picker was closed."));
        return;
      }
      if (data.action === pickerNs.Action.PICKED) {
        const docs = data.docs ?? [];
        const files: DrivePickedFile[] = docs
          .filter((doc): doc is Required<Pick<PickerDoc, "id">> & PickerDoc => Boolean(doc.id))
          .map((doc) => ({
            id: doc.id,
            name: doc.name || `drive-audio-${doc.id}`,
            mimeType: doc.mimeType || "audio/mpeg",
            url: doc.url,
          }));
        resolve(files);
      }
    });

    const picker = builder.build();
    picker.setVisible(true);
  });
}

/**
 * Downloads a picked Google Drive file using `files.get?alt=media`.
 */
export async function downloadDriveAudioFile(
  picked: DrivePickedFile,
  accessToken: string,
  signal?: AbortSignal,
): Promise<File> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("You appear to be offline. Reconnect to download from Drive.");
  }

  const endpoint = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(
    picked.id,
  )}?alt=media&supportsAllDrives=true`;

  const response = await fetch(endpoint, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    signal,
  });

  if (response.status === 401) {
    throw new DriveAuthError(
      "Your Google session expired. Please sign in again and retry.",
    );
  }

  if (!response.ok) {
    let detail = "";
    try {
      const json = (await response.json()) as { error?: { message?: string } };
      detail = json.error?.message ? `: ${json.error.message}` : "";
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(
      `Failed to download "${picked.name}" from Google Drive (HTTP ${response.status}${detail}).`,
    );
  }

  const blob = await response.blob();
  const mimeType = picked.mimeType || blob.type || "audio/mpeg";
  return new File([blob], picked.name, { type: mimeType });
}

export interface DriveFolder {
  id: string;
  name: string;
  webViewLink?: string;
}

export interface DriveUploadedFile {
  id: string;
  name: string;
  webViewLink?: string;
  description?: string;
}

const REELS_CLIPS_FOLDER_NAME = "Reels Clips";

async function parseDriveErrorMessage(response: Response): Promise<string> {
  try {
    const json = (await response.json()) as { error?: { message?: string } };
    return json.error?.message ? `: ${json.error.message}` : "";
  } catch {
    return "";
  }
}

/**
 * Finds the "Reels Clips" folder created by this app (visible under `drive.file` scope)
 * or creates it if none exists yet.
 */
export async function findOrCreateReelsClipsFolder(
  accessToken: string,
): Promise<DriveFolder> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("You appear to be offline. Reconnect to save to Google Drive.");
  }

  const query = `name = '${REELS_CLIPS_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(
    query,
  )}&fields=files(id,name,webViewLink)&pageSize=1&orderBy=createdTime`;

  const searchRes = await fetch(searchUrl, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (searchRes.status === 401) {
    throw new DriveAuthError(
      "Your Google session expired. Please sign in again and retry.",
    );
  }
  if (!searchRes.ok) {
    const detail = await parseDriveErrorMessage(searchRes);
    throw new Error(
      `Failed to look up "${REELS_CLIPS_FOLDER_NAME}" folder (HTTP ${searchRes.status}${detail}).`,
    );
  }

  const searchData = (await searchRes.json()) as { files?: DriveFolder[] };
  const existing = searchData.files?.[0];
  if (existing?.id) {
    return existing;
  }

  const createRes = await fetch(
    "https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        name: REELS_CLIPS_FOLDER_NAME,
        mimeType: "application/vnd.google-apps.folder",
      }),
    },
  );

  if (createRes.status === 401) {
    throw new DriveAuthError(
      "Your Google session expired. Please sign in again and retry.",
    );
  }
  if (!createRes.ok) {
    const detail = await parseDriveErrorMessage(createRes);
    throw new Error(
      `Failed to create "${REELS_CLIPS_FOLDER_NAME}" folder (HTTP ${createRes.status}${detail}).`,
    );
  }

  return (await createRes.json()) as DriveFolder;
}

/**
 * Uploads an exported MP3 blob into the "Reels Clips" folder with metadata description
 * using Drive API v3 `uploadType=multipart`.
 */
export async function uploadMp3ToReelsClips(params: {
  accessToken: string;
  blob: Blob;
  filename: string;
  description: string;
}): Promise<{ file: DriveUploadedFile; folder: DriveFolder }> {
  const { accessToken, blob, filename, description } = params;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("You appear to be offline. Reconnect to upload to Google Drive.");
  }

  const folder = await findOrCreateReelsClipsFolder(accessToken);

  const boundary = `reels_clipper_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const metadata = {
    name: filename,
    mimeType: "audio/mpeg",
    parents: [folder.id],
    description,
  };

  const preamble =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: audio/mpeg\r\n\r\n`;
  const closing = `\r\n--${boundary}--`;

  const multipartBody = new Blob([preamble, blob, closing], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const uploadRes = await fetch(
    "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,description",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": `multipart/related; boundary=${boundary}`,
      },
      body: multipartBody,
    },
  );

  if (uploadRes.status === 401) {
    throw new DriveAuthError(
      "Your Google session expired. Please sign in again and retry.",
    );
  }
  if (!uploadRes.ok) {
    const detail = await parseDriveErrorMessage(uploadRes);
    throw new Error(
      `Failed to upload "${filename}" to Google Drive (HTTP ${uploadRes.status}${detail}).`,
    );
  }

  const file = (await uploadRes.json()) as DriveUploadedFile;
  return { file, folder };
}
