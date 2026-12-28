"use client";

import Link from "next/link";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useAppContext } from "@/components/AppContext";
import { fetchAudioUrlAsFile } from "@/lib/audioFetch";
import { exportClipToMp3 } from "@/lib/ffmpeg";
import {
  DriveAuthError,
  DriveFolder,
  DrivePickedFile,
  DriveTokenSession,
  DriveUploadedFile,
  GoogleActionCancelledError,
  downloadDriveAudioFile,
  getGoogleConfig,
  pickDriveAudioFiles,
  revokeGoogleDriveToken,
  signInWithGoogleDrive,
  uploadMp3ToReelsClips,
} from "@/lib/google";
import {
  CLIP_DURATION_SECONDS,
  DECADES,
  Decade,
  LICENSE_OPTIONS,
  LicenseStatus,
  buildClipFilename,
  buildDriveDescription,
  computeFadeDurations,
  formatTime,
} from "@/types/clip";

interface ExportedOutput {
  url: string;
  blob: Blob;
  startTime: number;
  sizeBytes: number;
  clipDuration: number;
  fadeIn: number;
  fadeOut: number;
}

interface SavedDriveResult {
  file: DriveUploadedFile;
  folder: DriveFolder;
}

type PlaybackMode = "idle" | "full" | "clip";

export default function AudioTrimmer() {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);

  const {
    driveSession,
    setDriveSession,
    sessionExpired,
    setSessionExpired,
    pickedDriveFiles,
    setPickedDriveFiles,
    activeDriveFileId,
    setActiveDriveFileId,
    driveFileCacheRef,
    sourceFile,
    sourceUrl,
    sourceOriginLabel,
    decade,
    setDecade,
    title,
    setTitle,
    sourceLink,
    setSourceLink,
    license,
    setLicense,
    startTime,
    setStartTime,
    editorNotice,
    setEditorNotice,
    loadEditorTrack,
  } = useAppContext();

  const googleConfig = useMemo(() => getGoogleConfig(), []);

  const [isSigningIn, setIsSigningIn] = useState(false);
  const [isPickingDrive, setIsPickingDrive] = useState(false);
  const [isDownloadingDrive, setIsDownloadingDrive] = useState(false);
  const [pastedAudioUrl, setPastedAudioUrl] = useState("");
  const [isLoadingUrl, setIsLoadingUrl] = useState(false);
  const [nowMs, setNowMs] = useState<number>(0);

  const [duration, setDuration] = useState<number>(0);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [playbackMode, setPlaybackMode] = useState<PlaybackMode>("idle");
  const [isPlaying, setIsPlaying] = useState(false);

  const [isExporting, setIsExporting] = useState(false);
  const [exportStatus, setExportStatus] = useState<string>("");
  const [exportProgress, setExportProgress] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [exported, setExported] = useState<ExportedOutput | null>(null);
  const [isSavingToDrive, setIsSavingToDrive] = useState(false);
  const [confirmUnverifiedSave, setConfirmUnverifiedSave] = useState(false);
  const [savedToDrive, setSavedToDrive] = useState<SavedDriveResult | null>(null);

  const isShorterThan30 = duration > 0 && duration < CLIP_DURATION_SECONDS;
  const maxStartTime = useMemo(
    () => Math.max(0, Number((duration - CLIP_DURATION_SECONDS).toFixed(1))),
    [duration],
  );

  const fadeInfo = useMemo(
    () => computeFadeDurations(duration, startTime),
    [duration, startTime],
  );

  const clipEnd = useMemo(
    () => Math.min(duration, startTime + fadeInfo.clipDuration),
    [duration, startTime, fadeInfo.clipDuration],
  );

  const outputFilename = useMemo(
    () => buildClipFilename(decade, title, startTime),
    [decade, title, startTime],
  );

  const exportedFilename = useMemo(
    () =>
      exported
        ? buildClipFilename(decade, title, exported.startTime)
        : outputFilename,
    [exported, decade, title, outputFilename],
  );

  const hasValidDriveSession = Boolean(
    driveSession && nowMs < driveSession.expiresAt - 60_000,
  );

  const minutesRemaining =
    driveSession && hasValidDriveSession
      ? Math.max(
          1,
          Math.ceil((driveSession.expiresAt - 60_000 - nowMs) / 60_000),
        )
      : 0;

  // Track token expiry in memory so UI prompts again when it expires.
  useEffect(() => {
    if (!driveSession) return;

    const timer = window.setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (now >= driveSession.expiresAt - 60_000) {
        setDriveSession(null);
        setSessionExpired(true);
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [driveSession, setDriveSession, setSessionExpired]);

  // Surface connection loss cleanly without freezing the UI.
  useEffect(() => {
    const handleOffline = () => {
      setErrorMessage(
        "Internet connection lost. Local trimming still works; reconnect to use Google Drive or search.",
      );
    };
    const handleOnline = () => {
      setEditorNotice("Internet connection restored.");
      setErrorMessage(null);
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [setEditorNotice]);

  useEffect(() => {
    return () => {
      if (exported?.url) URL.revokeObjectURL(exported.url);
    };
  }, [exported]);

  useEffect(() => {
    return () => {
      downloadAbortRef.current?.abort();
    };
  }, []);

  const stopPlayback = () => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
    }
    setIsPlaying(false);
    setPlaybackMode("idle");
  };

  const resetLocalExportState = () => {
    stopPlayback();
    setErrorMessage(null);
    setExportStatus("");
    setExportProgress(0);
    setConfirmUnverifiedSave(false);
    setSavedToDrive(null);
    setDuration(0);
    setCurrentTime(0);
    setExported((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  };

  const handleLocalFileSelected = (file: File | undefined) => {
    if (!file) return;
    resetLocalExportState();
    loadEditorTrack({
      file,
      originLabel: "Local file",
      sourceLink: "",
      driveFileId: null,
      notice: null,
    });
  };

  const handleLoadAudioUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = pastedAudioUrl.trim();
    if (!trimmed || isLoadingUrl) return;

    setErrorMessage(null);
    setEditorNotice(null);
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setIsLoadingUrl(true);

    try {
      const { file } = await fetchAudioUrlAsFile({
        url: trimmed,
        sourceLabel: "pasted URL",
        signal: controller.signal,
      });
      resetLocalExportState();
      loadEditorTrack({
        file,
        originLabel: "Audio URL",
        sourceLink: trimmed,
        license: "Unverified",
        driveFileId: null,
        notice: `Loaded "${file.name}" from URL. Verify its license before saving.`,
      });
      setPastedAudioUrl("");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setEditorNotice("Cancelled loading audio URL.");
        return;
      }
      setErrorMessage(
        error instanceof Error ? error.message : "Could not load audio from that URL.",
      );
    } finally {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      setIsLoadingUrl(false);
    }
  };

  const ensureDriveSession = async (): Promise<DriveTokenSession> => {
    if (driveSession && Date.now() < driveSession.expiresAt - 60_000) {
      setNowMs(Date.now());
      return driveSession;
    }

    setIsSigningIn(true);
    try {
      const session = await signInWithGoogleDrive(googleConfig.clientId);
      setNowMs(Date.now());
      setDriveSession(session);
      setSessionExpired(false);
      return session;
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMessage(null);
    setEditorNotice(null);
    try {
      await ensureDriveSession();
      setEditorNotice("Signed in to Google Drive.");
    } catch (error) {
      if (error instanceof GoogleActionCancelledError) {
        setEditorNotice(error.message);
        return;
      }
      setErrorMessage(
        error instanceof Error ? error.message : "Google sign-in failed.",
      );
    }
  };

  const handleGoogleSignOut = () => {
    downloadAbortRef.current?.abort();
    if (driveSession?.accessToken) {
      revokeGoogleDriveToken(driveSession.accessToken);
    }
    setDriveSession(null);
    setSessionExpired(false);
    setPickedDriveFiles([]);
    setActiveDriveFileId(null);
    driveFileCacheRef.current.clear();
    setEditorNotice("Signed out of Google Drive.");
    setErrorMessage(null);
  };

  const loadPickedDriveTrack = async (
    picked: DrivePickedFile,
    sessionOverride?: DriveTokenSession,
  ) => {
    setErrorMessage(null);
    setEditorNotice(null);

    const cached = driveFileCacheRef.current.get(picked.id);
    if (cached) {
      resetLocalExportState();
      loadEditorTrack({
        file: cached,
        originLabel: "Google Drive",
        sourceLink: picked.url ?? "",
        driveFileId: picked.id,
        notice: null,
      });
      return;
    }

    let activeSession = sessionOverride ?? driveSession;
    if (!activeSession || Date.now() >= activeSession.expiresAt - 60_000) {
      try {
        activeSession = await ensureDriveSession();
      } catch (error) {
        if (error instanceof GoogleActionCancelledError) {
          setEditorNotice(error.message);
          return;
        }
        setErrorMessage(
          error instanceof Error ? error.message : "Google sign-in failed.",
        );
        return;
      }
    }

    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;
    setIsDownloadingDrive(true);

    try {
      const file = await downloadDriveAudioFile(
        picked,
        activeSession.accessToken,
        controller.signal,
      );
      driveFileCacheRef.current.set(picked.id, file);
      resetLocalExportState();
      loadEditorTrack({
        file,
        originLabel: "Google Drive",
        sourceLink: picked.url ?? "",
        driveFileId: picked.id,
        notice: `Loaded "${picked.name}" from Google Drive.`,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setEditorNotice(`Cancelled downloading "${picked.name}".`);
        return;
      }
      if (error instanceof DriveAuthError) {
        setDriveSession(null);
        setSessionExpired(true);
        setErrorMessage(error.message);
        return;
      }
      setErrorMessage(
        error instanceof Error
          ? error.message
          : `Failed to download "${picked.name}" from Google Drive.`,
      );
    } finally {
      if (downloadAbortRef.current === controller) {
        downloadAbortRef.current = null;
      }
      setIsDownloadingDrive(false);
    }
  };

  const handleOpenDrivePicker = async () => {
    setErrorMessage(null);
    setEditorNotice(null);

    let activeSession: DriveTokenSession;
    try {
      activeSession = await ensureDriveSession();
    } catch (error) {
      if (error instanceof GoogleActionCancelledError) {
        setEditorNotice(error.message);
        return;
      }
      setErrorMessage(
        error instanceof Error ? error.message : "Google sign-in failed.",
      );
      return;
    }

    setIsPickingDrive(true);
    let picked: DrivePickedFile[];
    try {
      picked = await pickDriveAudioFiles({
        apiKey: googleConfig.apiKey,
        appId: googleConfig.appId,
        accessToken: activeSession.accessToken,
      });
    } catch (error) {
      if (error instanceof GoogleActionCancelledError) {
        setEditorNotice(error.message);
        return;
      }
      setErrorMessage(
        error instanceof Error ? error.message : "Could not open Google Picker.",
      );
      return;
    } finally {
      setIsPickingDrive(false);
    }

    if (picked.length === 0) {
      setEditorNotice("No audio files were selected from Google Drive.");
      return;
    }

    setPickedDriveFiles((prev) => {
      const merged = new Map<string, DrivePickedFile>();
      for (const item of prev) merged.set(item.id, item);
      for (const item of picked) merged.set(item.id, item);
      return Array.from(merged.values());
    });

    await loadPickedDriveTrack(picked[0], activeSession);
  };

  const updateStartTime = (rawValue: number) => {
    if (!Number.isFinite(rawValue)) return;
    const clamped = Math.max(0, Math.min(maxStartTime, Number(rawValue.toFixed(1))));
    setStartTime(clamped);
    if (playbackMode === "clip") {
      stopPlayback();
    }
  };

  const handleLoadedMetadata = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const mediaDuration = Number.isFinite(audio.duration) ? audio.duration : 0;
    setDuration(mediaDuration);
    setCurrentTime(0);
  };

  const handleTimeUpdate = () => {
    const audio = audioRef.current;
    if (!audio) return;
    const now = audio.currentTime;
    setCurrentTime(now);

    if (playbackMode === "clip" && now >= clipEnd - 0.03) {
      audio.pause();
      audio.currentTime = startTime;
      setCurrentTime(startTime);
      setIsPlaying(false);
      setPlaybackMode("idle");
    }
  };

  const toggleFullPlayback = async () => {
    const audio = audioRef.current;
    if (!audio || !sourceUrl) return;
    setErrorMessage(null);

    try {
      if (isPlaying && playbackMode === "full") {
        stopPlayback();
        return;
      }
      setPlaybackMode("full");
      await audio.play();
      setIsPlaying(true);
    } catch {
      setErrorMessage("Could not play this audio file in the browser.");
      stopPlayback();
    }
  };

  const toggleClipPreview = async () => {
    const audio = audioRef.current;
    if (!audio || !sourceUrl || duration <= 0) return;
    setErrorMessage(null);

    try {
      if (isPlaying && playbackMode === "clip") {
        stopPlayback();
        return;
      }
      audio.currentTime = startTime;
      setCurrentTime(startTime);
      setPlaybackMode("clip");
      await audio.play();
      setIsPlaying(true);
    } catch {
      setErrorMessage("Could not preview this audio window.");
      stopPlayback();
    }
  };

  const handleSeekSong = (nextPosition: number) => {
    const audio = audioRef.current;
    if (!audio || duration <= 0) return;
    const clamped = Math.max(0, Math.min(duration, nextPosition));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
    if (playbackMode === "clip") {
      setPlaybackMode("full");
    }
  };

  const handleExport = async () => {
    if (!sourceFile || duration <= 0 || isExporting) return;
    setErrorMessage(null);
    setEditorNotice(null);
    setIsExporting(true);
    setExportProgress(0);
    setExportStatus("Preparing export...");

    try {
      const result = await exportClipToMp3({
        file: sourceFile,
        startTime,
        totalDuration: duration,
        onStatus: setExportStatus,
        onProgress: setExportProgress,
      });

      const nextUrl = URL.createObjectURL(result.blob);
      setConfirmUnverifiedSave(false);
      setSavedToDrive(null);
      setExported((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return {
          url: nextUrl,
          blob: result.blob,
          startTime,
          sizeBytes: result.blob.size,
          clipDuration: result.clipDuration,
          fadeIn: result.fadeIn,
          fadeOut: result.fadeOut,
        };
      });
      setExportStatus("Export ready.");
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : "Failed to export MP3 clip.";
      setErrorMessage(msg);
      setExportStatus("");
    } finally {
      setIsExporting(false);
    }
  };

  const executeSaveToDrive = async () => {
    if (!exported || isSavingToDrive) return;
    setErrorMessage(null);
    setEditorNotice(null);
    setConfirmUnverifiedSave(false);
    setIsSavingToDrive(true);

    try {
      const session = await ensureDriveSession();
      const description = buildDriveDescription({
        decade,
        title,
        sourceLink,
        license,
      });

      const result = await uploadMp3ToReelsClips({
        accessToken: session.accessToken,
        blob: exported.blob,
        filename: exportedFilename,
        description,
      });

      setSavedToDrive(result);
      setEditorNotice(
        `Saved "${result.file.name}" to "${result.folder.name}" in Google Drive.`,
      );
    } catch (error) {
      if (error instanceof GoogleActionCancelledError) {
        setEditorNotice(error.message);
        return;
      }
      if (error instanceof DriveAuthError) {
        setDriveSession(null);
        setSessionExpired(true);
        setErrorMessage(error.message);
        return;
      }
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to save clip to Google Drive.",
      );
    } finally {
      setIsSavingToDrive(false);
    }
  };

  const handleSaveToDriveClick = () => {
    if (!exported || isSavingToDrive) return;
    if (license === "Unverified") {
      setConfirmUnverifiedSave(true);
      return;
    }
    void executeSaveToDrive();
  };

  const windowLeftPercent = duration > 0 ? (startTime / duration) * 100 : 0;
  const windowWidthPercent =
    duration > 0 ? Math.min(100 - windowLeftPercent, (fadeInfo.clipDuration / duration) * 100) : 0;

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      {/* Header */}
      <header className="flex flex-col gap-2 border-b border-zinc-200 pb-5 dark:border-zinc-800 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-400">
            Reels Clipper · Trimmer
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50 sm:text-3xl">
            30-Second Audio Trimmer
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Load songs from your computer, Google Drive, or Music Search, trim 192 kbps MP3 clips, and save to Reels Clips.
          </p>
        </div>
        <span className="inline-flex w-fit items-center rounded-full border border-zinc-200 bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300">
          In-browser audio · Drive Sync
        </span>
      </header>

      {/* Step 1: Audio Source (Local file + Google Drive + Search link) */}
      <section className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              1. Choose an audio source
            </h2>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Pick MP3, WAV, M4A, OGG, FLAC, or AAC from your computer, Google Drive, or{" "}
              <Link
                href="/search"
                className="font-medium text-amber-600 underline hover:text-amber-500 dark:text-amber-400"
              >
                Music Search
              </Link>
              .
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac"
              className="hidden"
              onChange={(e) => handleLocalFileSelected(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center justify-center rounded-xl bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              {sourceFile ? "Choose local file" : "Choose audio file"}
            </button>

            {googleConfig.isConfigured && (
              <>
                {!hasValidDriveSession ? (
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={isSigningIn || isPickingDrive || isDownloadingDrive}
                    className="inline-flex items-center justify-center rounded-xl border border-zinc-300 bg-white px-4 py-2.5 text-sm font-medium text-zinc-900 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
                  >
                    {isSigningIn
                      ? "Signing in..."
                      : sessionExpired
                        ? "Reconnect Google"
                        : "Sign in with Google"}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleOpenDrivePicker}
                      disabled={isSigningIn || isPickingDrive || isDownloadingDrive}
                      className="inline-flex items-center justify-center rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isPickingDrive ? "Opening Picker..." : "Pick songs from Drive"}
                    </button>
                    <button
                      type="button"
                      onClick={handleGoogleSignOut}
                      disabled={isSigningIn || isPickingDrive}
                      className="inline-flex items-center justify-center rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm font-medium text-zinc-700 transition hover:bg-zinc-100 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                    >
                      Sign out
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* Google Drive session / config status */}
        {!googleConfig.isConfigured ? (
          <div className="rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
            Google Drive is not configured yet. Add{" "}
            <code className="font-mono">NEXT_PUBLIC_GOOGLE_CLIENT_ID</code>,{" "}
            <code className="font-mono">NEXT_PUBLIC_GOOGLE_API_KEY</code>, and{" "}
            <code className="font-mono">NEXT_PUBLIC_GOOGLE_APP_ID</code> to{" "}
            <code className="font-mono">.env.local</code> and restart the dev server.
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <span>
              {hasValidDriveSession
                ? `Google Drive connected (in-memory token · ~${minutesRemaining}m left)`
                : sessionExpired
                  ? "Google Drive session expired — sign in again to pick or save songs."
                  : "Google Drive: signed out (scope: drive.file only)"}
            </span>
            {isDownloadingDrive && (
              <button
                type="button"
                onClick={() => downloadAbortRef.current?.abort()}
                className="font-medium text-amber-600 hover:underline dark:text-amber-400"
              >
                Cancel download
              </button>
            )}
          </div>
        )}

        {isDownloadingDrive && (
          <div
            role="status"
            className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
          >
            Downloading audio file from Google Drive...
          </div>
        )}

        {/* Picked Google Drive tracks queue (supports multi-select) */}
        {pickedDriveFiles.length > 0 && (
          <div className="space-y-2 rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-800 dark:bg-zinc-900/60">
            <p className="text-xs font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
              Picked from Google Drive ({pickedDriveFiles.length})
            </p>
            <ul className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {pickedDriveFiles.map((item) => {
                const isActive = item.id === activeDriveFileId;
                return (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
                        {item.name}
                      </p>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400">
                        {item.mimeType}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isDownloadingDrive}
                      onClick={() => loadPickedDriveTrack(item)}
                      className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-medium transition disabled:opacity-50 ${
                        isActive
                          ? "bg-amber-600 text-white"
                          : "border border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-200 dark:hover:bg-zinc-800"
                      }`}
                    >
                      {isActive ? "Loaded" : "Load in editor"}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {sourceFile && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-2.5 text-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 rounded-md bg-zinc-200 px-2 py-0.5 text-xs font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                {sourceOriginLabel}
              </span>
              <span className="truncate font-medium text-zinc-900 dark:text-zinc-100">
                {sourceFile.name}
              </span>
            </div>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              {(sourceFile.size / (1024 * 1024)).toFixed(2)} MB
              {duration > 0 ? ` · ${formatTime(duration, true)} total` : ""}
            </span>
          </div>
        )}

        {/* Paste a direct audio URL */}
        <form
          onSubmit={handleLoadAudioUrl}
          className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center"
        >
          <input
            type="url"
            aria-label="Paste direct audio URL"
            value={pastedAudioUrl}
            onChange={(e) => setPastedAudioUrl(e.target.value)}
            placeholder="Or paste a direct audio URL (https://.../track.mp3)"
            className="w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
          />
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="submit"
              disabled={!pastedAudioUrl.trim() || isLoadingUrl || isDownloadingDrive}
              className="w-full rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800 sm:w-auto"
            >
              {isLoadingUrl ? "Loading URL..." : "Load URL"}
            </button>
            {isLoadingUrl && (
              <button
                type="button"
                onClick={() => downloadAbortRef.current?.abort()}
                className="text-xs font-medium text-amber-600 hover:underline dark:text-amber-400"
              >
                Cancel
              </button>
            )}
          </div>
        </form>

        {sourceUrl && (
          <audio
            ref={audioRef}
            src={sourceUrl}
            preload="metadata"
            onLoadedMetadata={handleLoadedMetadata}
            onTimeUpdate={handleTimeUpdate}
            onEnded={stopPlayback}
            onError={() => {
              setErrorMessage(
                "The browser could not decode this audio file directly, or the preview format is unsupported. You can still export MP3 if FFmpeg supports the format, or try an MP3/WAV/OGG track.",
              );
            }}
            className="hidden"
          />
        )}
      </section>

      {editorNotice && (
        <div
          role="status"
          className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-800 shadow-sm dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-200"
        >
          {editorNotice}
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
        >
          {errorMessage}
        </div>
      )}

      {/* Step 2: Editor */}
      {sourceFile && duration > 0 && (
        <section className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              2. Pick your 30-second window
            </h2>
            <div className="text-xs font-mono text-zinc-600 dark:text-zinc-400">
              Window: {formatTime(startTime, true)} → {formatTime(clipEnd, true)} (
              {fadeInfo.clipDuration.toFixed(1)}s)
            </div>
          </div>

          {isShorterThan30 && (
            <div
              role="status"
              className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200"
            >
              This song is shorter than 30 seconds ({duration.toFixed(1)}s). The entire
              track will be used, with fades adjusted proportionally ({fadeInfo.fadeIn}s
              fade-in, {fadeInfo.fadeOut}s fade-out).
            </div>
          )}

          {/* Visual timeline bar */}
          <div className="space-y-2">
            <div className="relative h-8 w-full overflow-hidden rounded-lg bg-zinc-100 dark:bg-zinc-900">
              <div
                className="absolute inset-y-0 rounded-md border border-amber-500/60 bg-amber-400/25 dark:bg-amber-400/20"
                style={{
                  left: `${windowLeftPercent}%`,
                  width: `${windowWidthPercent}%`,
                }}
              />
              <div
                className="absolute inset-y-0 w-0.5 bg-zinc-900 dark:bg-zinc-100"
                style={{
                  left: `${duration > 0 ? (currentTime / duration) * 100 : 0}%`,
                }}
              />
            </div>

            <div className="flex items-center gap-3">
              <span className="w-14 text-xs font-mono text-zinc-500">
                {formatTime(currentTime, true)}
              </span>
              <input
                type="range"
                aria-label="Seek audio position"
                min={0}
                max={duration}
                step={0.1}
                value={currentTime}
                onChange={(e) => handleSeekSong(Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-zinc-800 dark:accent-zinc-200"
              />
              <span className="w-14 text-right text-xs font-mono text-zinc-500">
                {formatTime(duration, true)}
              </span>
            </div>
          </div>

          {/* Start time controls: slider + number input */}
          <div className="grid gap-4 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900/60 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1.5">
              <label
                htmlFor="start-slider"
                className="block text-sm font-medium text-zinc-800 dark:text-zinc-200"
              >
                Clip start time (seconds)
              </label>
              <input
                id="start-slider"
                type="range"
                min={0}
                max={maxStartTime}
                step={0.5}
                value={startTime}
                disabled={isShorterThan30 || maxStartTime === 0}
                onChange={(e) => updateStartTime(Number(e.target.value))}
                className="h-2 w-full cursor-pointer accent-amber-600 disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>

            <div className="flex items-end gap-2">
              <div>
                <label
                  htmlFor="start-number"
                  className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
                >
                  Exact start (s)
                </label>
                <input
                  id="start-number"
                  type="number"
                  min={0}
                  max={maxStartTime}
                  step={0.1}
                  value={startTime}
                  disabled={isShorterThan30 || maxStartTime === 0}
                  onChange={(e) => updateStartTime(Number(e.target.value))}
                  className="mt-1 w-28 rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm font-mono text-zinc-900 focus:border-amber-500 focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
            </div>
          </div>

          {/* Playback controls */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={toggleFullPlayback}
              className="rounded-xl border border-zinc-300 bg-white px-4 py-2 text-sm font-medium text-zinc-800 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100 dark:hover:bg-zinc-800"
            >
              {isPlaying && playbackMode === "full" ? "Pause song" : "Play full song"}
            </button>

            <button
              type="button"
              onClick={toggleClipPreview}
              className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-amber-500"
            >
              {isPlaying && playbackMode === "clip"
                ? "Stop 30s preview"
                : `Preview ${isShorterThan30 ? `${fadeInfo.clipDuration.toFixed(1)}s` : "30s"} clip`}
            </button>

            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              Export adds {fadeInfo.fadeIn}s fade-in and {fadeInfo.fadeOut}s fade-out.
            </span>
          </div>
        </section>
      )}

      {/* Step 3: Details + Export */}
      {sourceFile && duration > 0 && (
        <section className="space-y-5 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            3. Clip details &amp; export
          </h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="clip-decade"
                className="block text-sm font-medium text-zinc-800 dark:text-zinc-200"
              >
                Decade
              </label>
              <select
                id="clip-decade"
                value={decade}
                onChange={(e) => setDecade(e.target.value as Decade)}
                className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              >
                {DECADES.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="clip-license"
                className="block text-sm font-medium text-zinc-800 dark:text-zinc-200"
              >
                License
              </label>
              <select
                id="clip-license"
                value={license}
                onChange={(e) => setLicense(e.target.value as LicenseStatus)}
                className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              >
                {LICENSE_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="clip-title"
                className="block text-sm font-medium text-zinc-800 dark:text-zinc-200"
              >
                Title
              </label>
              <input
                id="clip-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Moonlight Sonata (Mvt. 1)"
                className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>

            <div>
              <label
                htmlFor="clip-source"
                className="block text-sm font-medium text-zinc-800 dark:text-zinc-200"
              >
                Source link
              </label>
              <input
                id="clip-source"
                type="url"
                value={sourceLink}
                onChange={(e) => setSourceLink(e.target.value)}
                placeholder="https://commons.wikimedia.org/..."
                className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>
          </div>

          {license === "Unverified" && (
            <div
              role="alert"
              className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
            >
              <strong>Unverified license:</strong> Confirm both the composition and the
              recording are copyright-free before publishing or saving this clip.
            </div>
          )}

          <div className="flex flex-col gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-900/60 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                Output filename
              </p>
              <p className="truncate font-mono text-sm text-zinc-900 dark:text-zinc-100">
                {outputFilename}
              </p>
            </div>

            <button
              type="button"
              onClick={handleExport}
              disabled={isExporting}
              className="inline-flex shrink-0 items-center justify-center rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
            >
              {isExporting ? "Exporting MP3..." : "Export MP3 (192 kbps)"}
            </button>
          </div>

          {isExporting && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-400">
                <span>{exportStatus}</span>
                <span>{Math.round(exportProgress * 100)}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                <div
                  className="h-full bg-amber-600 transition-all duration-150"
                  style={{ width: `${Math.round(exportProgress * 100)}%` }}
                />
              </div>
            </div>
          )}

          {exported && (
            <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-emerald-950 dark:text-emerald-200">
                    Clip ready ({exported.clipDuration.toFixed(1)}s ·{" "}
                    {(exported.sizeBytes / 1024).toFixed(0)} KB)
                  </p>
                  <p className="truncate font-mono text-xs text-emerald-800 dark:text-emerald-300">
                    {exportedFilename} (fade in {exported.fadeIn}s, fade out{" "}
                    {exported.fadeOut}s)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {googleConfig.isConfigured && (
                    <button
                      type="button"
                      onClick={handleSaveToDriveClick}
                      disabled={isSavingToDrive}
                      className="inline-flex shrink-0 items-center justify-center rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isSavingToDrive ? "Saving to Drive..." : "Save to Drive"}
                    </button>
                  )}

                  <a
                    href={exported.url}
                    download={exportedFilename}
                    className="inline-flex shrink-0 items-center justify-center rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-600"
                  >
                    Download MP3
                  </a>
                </div>
              </div>

              {confirmUnverifiedSave && (
                <div
                  role="alert"
                  className="flex flex-col gap-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/70 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p>
                    <strong>Unverified license warning:</strong> This clip is marked{" "}
                    <em>Unverified</em>. Confirm both the composition and recording are
                    copyright-free before saving to Google Drive.
                  </p>
                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void executeSaveToDrive()}
                      disabled={isSavingToDrive}
                      className="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-600 disabled:opacity-60"
                    >
                      Save anyway
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmUnverifiedSave(false)}
                      className="rounded-lg border border-amber-400 px-3 py-1.5 text-xs font-medium text-amber-950 transition hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200 dark:hover:bg-amber-900/50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {savedToDrive && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-white/80 px-3 py-2 text-xs text-emerald-950 dark:border-emerald-800 dark:bg-zinc-900/70 dark:text-emerald-200">
                  <span>
                    Saved to Drive folder <strong>{savedToDrive.folder.name}</strong> as{" "}
                    <code className="font-mono">{savedToDrive.file.name}</code>
                  </span>
                  {savedToDrive.file.webViewLink && (
                    <a
                      href={savedToDrive.file.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-semibold text-emerald-700 underline hover:text-emerald-600 dark:text-emerald-300"
                    >
                      Open in Drive
                    </a>
                  )}
                </div>
              )}

              <audio controls src={exported.url} className="w-full" />
            </div>
          )}
        </section>
      )}
    </div>
  );
}
