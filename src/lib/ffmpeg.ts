"use client";

import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { computeFadeDurations } from "@/types/clip";

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoadPromise: Promise<FFmpeg> | null = null;
let coreBlobUrls: { coreURL: string; wasmURL: string } | null = null;

async function toBlobURL(url: string, mimeType: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url} (${response.status} ${response.statusText})`);
  }
  const buffer = await response.arrayBuffer();
  const blob = new Blob([buffer], { type: mimeType });
  return URL.createObjectURL(blob);
}

/**
 * Lazily loads @ffmpeg/ffmpeg and the single-threaded core from /public/ffmpeg/
 * only on the client and only when first needed.
 */
export async function getLoadedFfmpeg(
  onStatus?: (message: string) => void,
): Promise<FFmpeg> {
  if (typeof window === "undefined") {
    throw new Error("FFmpeg can only run in the browser.");
  }

  if (ffmpegInstance?.loaded) {
    return ffmpegInstance;
  }

  if (ffmpegLoadPromise) {
    return ffmpegLoadPromise;
  }

  ffmpegLoadPromise = (async () => {
    try {
      onStatus?.("Loading audio engine (~34 MB, first time only)...");
      const { FFmpeg } = await import("@ffmpeg/ffmpeg");
      const ffmpeg = new FFmpeg();

      if (!coreBlobUrls) {
        const [coreURL, wasmURL] = await Promise.all([
          toBlobURL("/ffmpeg/ffmpeg-core.js", "text/javascript"),
          toBlobURL("/ffmpeg/ffmpeg-core.wasm", "application/wasm"),
        ]);
        coreBlobUrls = { coreURL, wasmURL };
      }

      await ffmpeg.load({
        coreURL: coreBlobUrls.coreURL,
        wasmURL: coreBlobUrls.wasmURL,
      });

      ffmpegInstance = ffmpeg;
      return ffmpeg;
    } catch (error) {
      ffmpegInstance = null;
      throw error;
    } finally {
      ffmpegLoadPromise = null;
    }
  })();

  return ffmpegLoadPromise;
}

function getInputExtension(file: File): string {
  const match = /\.([a-zA-Z0-9]+)$/.exec(file.name);
  if (match) {
    return match[1].toLowerCase();
  }
  if (file.type === "audio/wav" || file.type === "audio/x-wav") return "wav";
  if (file.type === "audio/mp4" || file.type === "audio/x-m4a" || file.type === "audio/aac") {
    return "m4a";
  }
  if (file.type === "audio/ogg") return "ogg";
  if (file.type === "audio/flac") return "flac";
  return "mp3";
}

export interface TrimExportOptions {
  file: File;
  startTime: number;
  totalDuration: number;
  onStatus?: (message: string) => void;
  onProgress?: (ratio: number) => void;
}

export interface TrimExportResult {
  blob: Blob;
  clipDuration: number;
  fadeIn: number;
  fadeOut: number;
}

/**
 * Trims an audio file to up to 30 seconds starting at `startTime`,
 * applies fade-in/fade-out, encodes to 192 kbps MP3, and deletes temp files.
 */
export async function exportClipToMp3({
  file,
  startTime,
  totalDuration,
  onStatus,
  onProgress,
}: TrimExportOptions): Promise<TrimExportResult> {
  const { clipDuration, fadeIn, fadeOut, fadeOutStart } = computeFadeDurations(
    totalDuration,
    startTime,
  );

  if (clipDuration <= 0) {
    throw new Error("Audio duration must be greater than 0 seconds.");
  }

  const ffmpeg = await getLoadedFfmpeg(onStatus);
  const ext = getInputExtension(file);
  const jobId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const inputName = `input_${jobId}.${ext}`;
  const outputName = `output_${jobId}.mp3`;

  const logs: string[] = [];
  const handleLog = ({ message }: { message: string }) => {
    logs.push(message);
    if (logs.length > 40) logs.shift();
  };
  const handleProgress = ({ progress }: { progress: number }) => {
    if (Number.isFinite(progress)) {
      onProgress?.(Math.min(1, Math.max(0, progress)));
    }
  };

  ffmpeg.on("log", handleLog);
  ffmpeg.on("progress", handleProgress);

  try {
    onStatus?.("Reading audio file...");
    const inputBytes = new Uint8Array(await file.arrayBuffer());
    await ffmpeg.writeFile(inputName, inputBytes);

    onStatus?.("Trimming, applying fades, and encoding MP3 (192 kbps)...");
    onProgress?.(0);

    const filterGraph = [
      "asetpts=PTS-STARTPTS",
      `afade=t=in:st=0:d=${fadeIn}`,
      `afade=t=out:st=${fadeOutStart}:d=${fadeOut}`,
    ].join(",");

    const exitCode = await ffmpeg.exec([
      "-i",
      inputName,
      "-ss",
      startTime.toFixed(3),
      "-t",
      clipDuration.toFixed(3),
      "-vn",
      "-af",
      filterGraph,
      "-c:a",
      "libmp3lame",
      "-b:a",
      "192k",
      outputName,
    ]);

    if (exitCode !== 0) {
      const tail = logs.slice(-5).join(" | ");
      throw new Error(
        `FFmpeg exited with code ${exitCode}${tail ? `: ${tail}` : ""}`,
      );
    }

    const outputData = await ffmpeg.readFile(outputName);
    if (!(outputData instanceof Uint8Array)) {
      throw new Error("Unexpected text output from FFmpeg.");
    }

    onProgress?.(1);
    const blob = new Blob([outputData.slice().buffer], { type: "audio/mpeg" });

    return {
      blob,
      clipDuration,
      fadeIn,
      fadeOut,
    };
  } finally {
    ffmpeg.off("log", handleLog);
    ffmpeg.off("progress", handleProgress);
    await ffmpeg.deleteFile(inputName).catch(() => {});
    await ffmpeg.deleteFile(outputName).catch(() => {});
  }
}
