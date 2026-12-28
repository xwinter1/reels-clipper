export const DECADES = [
  "1800s",
  "1810s",
  "1820s",
  "1830s",
  "1840s",
  "1850s",
  "1860s",
  "1870s",
  "1880s",
  "1890s",
  "1900s",
  "1910s",
  "1920s",
  "1930s",
  "1940s",
  "1950s",
] as const;

export type Decade = (typeof DECADES)[number];

export const LICENSE_OPTIONS = [
  "Public domain",
  "Royalty-free",
  "Unverified",
] as const;

export type LicenseStatus = (typeof LICENSE_OPTIONS)[number];

export const CLIP_DURATION_SECONDS = 30;
export const FADE_IN_SECONDS = 1;
export const FADE_OUT_SECONDS = 2;

export interface ClipDetails {
  decade: Decade;
  title: string;
  sourceLink: string;
  license: LicenseStatus;
}

export interface FadeDurations {
  clipDuration: number;
  fadeIn: number;
  fadeOut: number;
  fadeOutStart: number;
}

/**
 * Computes clip duration and fade-in / fade-out timings.
 * Keeps 1s fade-in and 2s fade-out when clip >= 3s, and scales proportionally for shorter clips.
 */
export function computeFadeDurations(
  totalDuration: number,
  startTime: number,
): FadeDurations {
  const safeTotal = Number.isFinite(totalDuration) && totalDuration > 0 ? totalDuration : 0;
  const safeStart = Math.max(0, Math.min(startTime, safeTotal));
  const remaining = Math.max(0, safeTotal - safeStart);
  const clipDuration = Math.min(CLIP_DURATION_SECONDS, remaining);

  if (clipDuration <= 0) {
    return { clipDuration: 0, fadeIn: 0, fadeOut: 0, fadeOutStart: 0 };
  }

  const totalDefaultFade = FADE_IN_SECONDS + FADE_OUT_SECONDS;
  if (clipDuration >= totalDefaultFade) {
    const fadeIn = FADE_IN_SECONDS;
    const fadeOut = FADE_OUT_SECONDS;
    return {
      clipDuration,
      fadeIn,
      fadeOut,
      fadeOutStart: Math.max(0, clipDuration - fadeOut),
    };
  }

  const fadeIn = Number(((clipDuration * FADE_IN_SECONDS) / totalDefaultFade).toFixed(3));
  const fadeOut = Number(((clipDuration * FADE_OUT_SECONDS) / totalDefaultFade).toFixed(3));
  return {
    clipDuration,
    fadeIn,
    fadeOut,
    fadeOutStart: Math.max(0, Number((clipDuration - fadeOut).toFixed(3))),
  };
}

/**
 * Formats seconds as mm:ss (or m:ss.d when decimals are requested).
 */
export function formatTime(seconds: number, withTenths = false): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return withTenths ? "0:00.0" : "0:00";
  }
  const mins = Math.floor(seconds / 60);
  const secs = seconds - mins * 60;
  if (withTenths) {
    const wholeSecs = Math.floor(secs);
    const tenths = Math.floor((secs - wholeSecs) * 10);
    return `${mins}:${String(wholeSecs).padStart(2, "0")}.${tenths}`;
  }
  const roundedSecs = Math.floor(secs);
  return `${mins}:${String(roundedSecs).padStart(2, "0")}`;
}

/**
 * Formats start time cleanly for filenames (e.g., 12 or 12.5).
 */
export function formatStartSeconds(startTime: number): string {
  const rounded = Math.round(startTime * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

/**
 * Builds the required output filename: `{decade} - {title} - {start}s.mp3`.
 */
export function buildClipFilename(
  decade: Decade,
  title: string,
  startTime: number,
): string {
  const cleanTitle = (title.trim() || "Untitled Clip")
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  const startLabel = formatStartSeconds(Math.max(0, startTime));
  return `${decade} - ${cleanTitle} - ${startLabel}s.mp3`;
}

/**
 * Derives a readable initial clip title from an uploaded filename.
 */
export function titleFromFilename(filename: string): string {
  const withoutExt = filename.replace(/\.[^.]+$/, "");
  return withoutExt.replace(/[_]+/g, " ").trim() || "Untitled Clip";
}

/**
 * Formats source link and license metadata for the Google Drive file description.
 */
export function buildDriveDescription(details: ClipDetails): string {
  const sourceText = details.sourceLink.trim() || "Local file (no source link provided)";
  const cleanTitle = details.title.trim() || "Untitled Clip";
  return [
    `Source: ${sourceText}`,
    `License: ${details.license}`,
    `Decade: ${details.decade}`,
    `Title: ${cleanTitle}`,
  ].join("\n");
}
