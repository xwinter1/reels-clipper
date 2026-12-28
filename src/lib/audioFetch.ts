"use client";

import { isAllowedAudioProxyUrl } from "@/lib/allowedAudioHosts";
import type { SearchTrack } from "@/types/search";

function extensionFromUrlAndMime(url: string, responseType: string, fallbackMime?: string): string {
  const mime = (responseType || fallbackMime || "").toLowerCase();
  if (mime.includes("mpeg") || mime.includes("mp3")) return "mp3";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("flac")) return "flac";
  if (mime.includes("mp4") || mime.includes("aac")) return "m4a";
  if (mime.includes("webm")) return "webm";

  const pathMatch = /\.([a-zA-Z0-9]{2,5})(?:$|\?)/.exec(url);
  if (pathMatch) return pathMatch[1].toLowerCase();
  return "mp3";
}

function buildSafeFilename(title: string, ext: string): string {
  const safeTitle = (title || "track")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return `${safeTitle}.${ext}`;
}

function titleFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const segment = parsed.pathname.split("/").filter(Boolean).pop() ?? "audio-track";
    const decoded = decodeURIComponent(segment).replace(/\.[^.]+$/, "");
    return decoded.replace(/[_-]+/g, " ").trim() || "Audio URL Track";
  } catch {
    return "Audio URL Track";
  }
}

/**
 * Fetches an audio file directly from an HTTPS URL (trying browser CORS first,
 * and falling back to `/api/audio-proxy` only for allowed source domains).
 */
export async function fetchAudioUrlAsFile(params: {
  url: string;
  title?: string;
  fallbackMime?: string;
  sourceLabel?: string;
  signal?: AbortSignal;
}): Promise<{ file: File; viaProxy: boolean }> {
  const { url, title, fallbackMime, sourceLabel = "source", signal } = params;

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    throw new Error("You appear to be offline. Reconnect to download this track.");
  }

  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new Error("Please enter a valid audio URL (starting with https://).");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only http:// or https:// audio URLs are supported.");
  }

  // 1. Try direct browser fetch first
  try {
    const directRes = await fetch(parsed.toString(), { mode: "cors", signal });
    if (directRes.ok) {
      const contentType = directRes.headers.get("content-type") || fallbackMime || "";
      if (contentType.toLowerCase().includes("text/html")) {
        throw new Error(
          "That URL returned an HTML web page instead of a direct audio file.",
        );
      }
      const blob = await directRes.blob();
      const ext = extensionFromUrlAndMime(parsed.toString(), blob.type || contentType, fallbackMime);
      const file = new File(
        [blob],
        buildSafeFilename(title || titleFromUrl(parsed.toString()), ext),
        { type: blob.type || contentType || "audio/mpeg" },
      );
      return { file, viaProxy: false };
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    if (
      error instanceof Error &&
      error.message.includes("HTML web page")
    ) {
      throw error;
    }
    // Likely CORS block — check whether proxy allows this domain
  }

  // 2. Fallback to streaming Next.js route handler only for allowed source hosts
  if (!isAllowedAudioProxyUrl(parsed.toString())) {
    throw new Error(
      `Browser cross-origin access (CORS) was blocked by ${parsed.hostname}. Download the audio file to your computer and load it via "Choose audio file".`,
    );
  }

  const proxyUrl = `/api/audio-proxy?url=${encodeURIComponent(parsed.toString())}`;
  const proxyRes = await fetch(proxyUrl, { signal });
  if (!proxyRes.ok) {
    let detail = "";
    try {
      const errJson = (await proxyRes.json()) as { error?: string };
      detail = errJson.error ? `: ${errJson.error}` : "";
    } catch {
      // Ignore non-JSON error
    }
    throw new Error(
      `Could not download audio from ${sourceLabel} (HTTP ${proxyRes.status}${detail}).`,
    );
  }

  const contentType = proxyRes.headers.get("content-type") || fallbackMime || "";
  const blob = await proxyRes.blob();
  const ext = extensionFromUrlAndMime(parsed.toString(), blob.type || contentType, fallbackMime);
  const file = new File(
    [blob],
    buildSafeFilename(title || titleFromUrl(parsed.toString()), ext),
    { type: blob.type || contentType || "audio/mpeg" },
  );
  return { file, viaProxy: true };
}

export async function fetchSearchTrackAsFile(
  track: SearchTrack,
  signal?: AbortSignal,
): Promise<{ file: File; viaProxy: boolean }> {
  return fetchAudioUrlAsFile({
    url: track.audioUrl,
    title: track.title,
    fallbackMime: track.mimeType,
    sourceLabel: track.sourceName,
    signal,
  });
}
