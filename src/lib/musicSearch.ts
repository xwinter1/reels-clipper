import { DECADES, Decade, LicenseStatus } from "@/types/clip";
import {
  DECADE_DEFAULT_QUERIES,
  SearchTrack,
  SourceSearchOutcome,
} from "@/types/search";

export interface SearchMusicParams {
  query: string;
  decade: Decade | "all";
  onlyPublicDomain: boolean;
  signal?: AbortSignal;
}

const PLAYABLE_AUDIO_MIME_PREFIXES = [
  "audio/mpeg",
  "audio/mp3",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/flac",
  "audio/x-flac",
  "audio/mp4",
  "audio/aac",
  "audio/webm",
  "application/ogg",
];

function isPlayableAudioMime(mime: string | undefined): boolean {
  if (!mime) return false;
  const normalized = mime.split(";")[0].trim().toLowerCase();
  return PLAYABLE_AUDIO_MIME_PREFIXES.some((prefix) => normalized === prefix);
}

function stripHtml(raw: string | undefined): string {
  if (!raw) return "";
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function extractValidYear(raw: string | number | undefined): string {
  if (raw === undefined || raw === null) return "Unknown";
  const match = /\b(1[789]\d{2}|20[0-2]\d)\b/.exec(String(raw));
  return match ? match[1] : "Unknown";
}

function resolveDecadeHint(decade: Decade | "all"): Decade {
  return decade === "all" ? "1920s" : decade;
}

function buildEffectiveQuery(query: string, decade: Decade | "all"): string {
  const trimmed = query.trim();
  if (trimmed) return trimmed;
  if (decade !== "all") return DECADE_DEFAULT_QUERIES[decade];
  return "classical piano";
}

function classifyWikimediaLicense(params: {
  shortName: string;
  licenseUrl: string;
  copyrighted: string;
  categories: string;
}): { license: LicenseStatus; label: string; note?: string } {
  const shortLower = params.shortName.toLowerCase();
  const urlLower = params.licenseUrl.toLowerCase();
  const catLower = params.categories.toLowerCase();

  if (params.copyrighted.toLowerCase() === "true" && !shortLower.includes("cc")) {
    return {
      license: "Unverified",
      label: params.shortName || "Copyrighted / Unverified",
      note: "Source metadata flags this file as copyrighted.",
    };
  }

  if (
    shortLower.includes("cc0") ||
    shortLower.includes("cc-zero") ||
    urlLower.includes("publicdomain/zero") ||
    catLower.includes("cc-zero")
  ) {
    return { license: "Public domain", label: params.shortName || "CC0" };
  }

  if (
    shortLower.includes("pdm") ||
    shortLower.includes("public domain mark") ||
    urlLower.includes("publicdomain/mark")
  ) {
    return {
      license: "Public domain",
      label: params.shortName || "Public Domain Mark",
    };
  }

  if (
    shortLower.includes("pd-self") ||
    shortLower.includes("pd-author") ||
    shortLower.includes("pd-usgov") ||
    shortLower.includes("pd-us-1923") ||
    shortLower === "pd-us" ||
    shortLower === "public domain"
  ) {
    return {
      license: "Public domain",
      label: params.shortName || "Public domain",
    };
  }

  // PD-old-* typically confirms composer's age, not necessarily the performer's recording rights.
  if (shortLower.includes("pd-old") || shortLower.startsWith("pd-")) {
    return {
      license: "Unverified",
      label: `${params.shortName} (recording unconfirmed)`,
      note: "Composition may be public domain, but recording rights are not explicitly CC0/PD.",
    };
  }

  if (shortLower.startsWith("cc by") || shortLower.startsWith("cc-by")) {
    return {
      license: "Royalty-free",
      label: params.shortName,
    };
  }

  return {
    license: "Unverified",
    label: params.shortName || "Unverified",
    note: "No clear CC0 or Public Domain license found in file metadata.",
  };
}

interface WikimediaPage {
  pageid?: number;
  title?: string;
  imageinfo?: Array<{
    url?: string;
    descriptionurl?: string;
    mime?: string;
    duration?: number;
    extmetadata?: Record<string, { value?: string }>;
  }>;
}

export async function searchWikimediaCommons({
  query,
  decade,
  onlyPublicDomain,
  signal,
}: SearchMusicParams): Promise<SourceSearchOutcome> {
  const sourceId = "wikimedia" as const;
  const sourceName = "Wikimedia Commons" as const;

  try {
    const searchTerm = buildEffectiveQuery(query, decade);
    const gsrsearch = `filetype:audio ${searchTerm}`;
    const url =
      `https://commons.wikimedia.org/w/api.php` +
      `?action=query&format=json&origin=*` +
      `&generator=search&gsrnamespace=6&gsrlimit=18` +
      `&gsrsearch=${encodeURIComponent(gsrsearch)}` +
      `&prop=imageinfo&iiprop=url|mime|extmetadata|size`;

    const response = await fetch(url, { signal });
    if (!response.ok) {
      return {
        sourceId,
        sourceName,
        results: [],
        error: `Wikimedia Commons returned HTTP ${response.status}.`,
      };
    }

    const data = (await response.json()) as {
      error?: { code?: string; info?: string };
      query?: { pages?: Record<string, WikimediaPage> };
    };

    if (data.error) {
      return {
        sourceId,
        sourceName,
        results: [],
        error: data.error.info || `Wikimedia Commons error (${data.error.code}).`,
      };
    }

    const pages = Object.values(data.query?.pages ?? {});
    const results: SearchTrack[] = [];

    for (const page of pages) {
      const info = page.imageinfo?.[0];
      if (!info?.url || !isPlayableAudioMime(info.mime)) continue;

      const meta = info.extmetadata ?? {};
      const lic = classifyWikimediaLicense({
        shortName: stripHtml(meta.LicenseShortName?.value),
        licenseUrl: stripHtml(meta.LicenseUrl?.value),
        copyrighted: stripHtml(meta.Copyrighted?.value),
        categories: stripHtml(meta.Categories?.value),
      });

      if (onlyPublicDomain && lic.license !== "Public domain") {
        continue;
      }

      const rawTitle =
        stripHtml(meta.ObjectName?.value) ||
        (page.title ?? "").replace(/^File:/i, "").replace(/\.[^.]+$/, "");
      const artist = stripHtml(meta.Artist?.value) || "Unknown";
      // DateTime is file upload time; only treat DateTimeOriginal as recording year if present.
      const recordedYear = extractValidYear(stripHtml(meta.DateTimeOriginal?.value));

      results.push({
        id: `wm-${page.pageid ?? info.url}`,
        title: rawTitle || "Untitled audio",
        composerOrArtist: artist,
        composedYear: "Unknown",
        recordedYear,
        decadeHint: resolveDecadeHint(decade),
        durationSeconds:
          typeof info.duration === "number" && Number.isFinite(info.duration)
            ? Math.round(info.duration)
            : null,
        audioUrl: info.url,
        mimeType: info.mime || "audio/ogg",
        sourceId,
        sourceName,
        sourcePageUrl:
          info.descriptionurl ||
          `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title ?? "")}`,
        license: lic.license,
        licenseLabel: lic.label,
        licenseNote: lic.note,
      });
    }

    return { sourceId, sourceName, results };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    return {
      sourceId,
      sourceName,
      results: [],
      error:
        error instanceof Error
          ? error.message
          : "Failed to query Wikimedia Commons.",
    };
  }
}

interface OpenverseAudioItem {
  id: string;
  title?: string;
  url?: string;
  foreign_landing_url?: string;
  detail_url?: string;
  creator?: string;
  license?: string;
  license_version?: string;
  filetype?: string;
  duration?: number;
}

function filetypeToMime(filetype: string | undefined): string {
  const ft = (filetype ?? "").toLowerCase();
  if (ft === "mp3") return "audio/mpeg";
  if (ft === "wav") return "audio/wav";
  if (ft === "ogg" || ft === "oga") return "audio/ogg";
  if (ft === "flac") return "audio/flac";
  if (ft === "m4a" || ft === "mp4") return "audio/mp4";
  return "audio/mpeg";
}

function classifyOpenverseLicense(
  license: string | undefined,
  version: string | undefined,
): { license: LicenseStatus; label: string } {
  const lic = (license ?? "").toLowerCase();
  const ver = version ? ` ${version}` : "";
  if (lic === "cc0") {
    return { license: "Public domain", label: `CC0${ver}` };
  }
  if (lic === "pdm") {
    return { license: "Public domain", label: `Public Domain Mark${ver}` };
  }
  if (lic.startsWith("by")) {
    return {
      license: "Royalty-free",
      label: `CC ${lic.toUpperCase()}${ver}`,
    };
  }
  return {
    license: "Unverified",
    label: license ? license.toUpperCase() : "Unverified",
  };
}

export async function searchOpenverse({
  query,
  decade,
  onlyPublicDomain,
  signal,
}: SearchMusicParams): Promise<SourceSearchOutcome> {
  const sourceId = "openverse" as const;
  const sourceName = "Openverse" as const;

  try {
    const searchTerm = buildEffectiveQuery(query, decade);
    const params = new URLSearchParams({
      q: searchTerm,
      page_size: "18",
    });
    if (onlyPublicDomain) {
      params.set("license", "cc0,pdm");
    }

    const response = await fetch(
      `https://api.openverse.org/v1/audio/?${params.toString()}`,
      { signal },
    );

    if (response.status === 429) {
      return {
        sourceId,
        sourceName,
        results: [],
        error: "Openverse rate limit reached (HTTP 429). Try again shortly.",
      };
    }

    if (!response.ok) {
      return {
        sourceId,
        sourceName,
        results: [],
        error: `Openverse returned HTTP ${response.status}.`,
      };
    }

    const data = (await response.json()) as { results?: OpenverseAudioItem[] };
    const items = data.results ?? [];
    const results: SearchTrack[] = [];

    for (const item of items) {
      if (!item.url) continue;
      const lic = classifyOpenverseLicense(item.license, item.license_version);
      if (onlyPublicDomain && lic.license !== "Public domain") continue;

      results.push({
        id: `ov-${item.id}`,
        title: item.title?.trim() || "Untitled audio",
        composerOrArtist: item.creator?.trim() || "Unknown",
        composedYear: "Unknown",
        recordedYear: "Unknown",
        decadeHint: resolveDecadeHint(decade),
        durationSeconds:
          typeof item.duration === "number" && Number.isFinite(item.duration)
            ? Math.round(item.duration / 1000)
            : null,
        audioUrl: item.url,
        mimeType: filetypeToMime(item.filetype),
        sourceId,
        sourceName,
        sourcePageUrl:
          item.foreign_landing_url ||
          item.detail_url ||
          `https://openverse.org/audio/${item.id}`,
        license: lic.license,
        licenseLabel: lic.label,
      });
    }

    return { sourceId, sourceName, results };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    return {
      sourceId,
      sourceName,
      results: [],
      error:
        error instanceof Error ? error.message : "Failed to query Openverse.",
    };
  }
}

interface IaSearchDoc {
  identifier: string;
  title?: string | string[];
  creator?: string | string[];
  date?: string;
  year?: string | number;
  licenseurl?: string;
}

interface IaMetadataFile {
  name?: string;
  format?: string;
  length?: string;
  size?: string;
}

interface IaMetadataResponse {
  d1?: string;
  dir?: string;
  metadata?: {
    licenseurl?: string;
    date?: string;
    year?: string | number;
  };
  files?: IaMetadataFile[];
}

function classifyIaLicense(licenseUrl: string | undefined): {
  license: LicenseStatus;
  label: string;
  note?: string;
} {
  const url = (licenseUrl ?? "").trim().toLowerCase();
  if (!url) {
    return {
      license: "Unverified",
      label: "No license URL (Unverified)",
      note: "Internet Archive item has no explicit CC0 or Public Domain license URL.",
    };
  }
  if (url.includes("creativecommons.org/publicdomain/zero")) {
    return { license: "Public domain", label: "CC0" };
  }
  if (url.includes("creativecommons.org/publicdomain/mark")) {
    return { license: "Public domain", label: "Public Domain Mark" };
  }
  if (url.includes("creativecommons.org/licenses/publicdomain")) {
    return { license: "Public domain", label: "Public Domain Dedication" };
  }
  if (url.includes("creativecommons.org/licenses/by")) {
    return { license: "Royalty-free", label: "Creative Commons BY" };
  }
  return {
    license: "Unverified",
    label: "Unverified license",
    note: `License URL (${licenseUrl}) is not CC0 or Public Domain Mark.`,
  };
}

function pickBestIaAudioFile(files: IaMetadataFile[]): {
  file: IaMetadataFile;
  mimeType: string;
} | null {
  const priorities: Array<{ ext: RegExp; mime: string }> = [
    { ext: /\.mp3$/i, mime: "audio/mpeg" },
    { ext: /\.ogg$/i, mime: "audio/ogg" },
    { ext: /\.m4a$/i, mime: "audio/mp4" },
    { ext: /\.wav$/i, mime: "audio/wav" },
    { ext: /\.flac$/i, mime: "audio/flac" },
  ];

  for (const rule of priorities) {
    const matches = files.filter(
      (f) => f.name && rule.ext.test(f.name) && Number(f.size || 0) < 40 * 1024 * 1024,
    );
    if (matches.length > 0) {
      // Prefer moderate-size playable file over giant multi-hour compilations
      matches.sort((a, b) => Number(a.size || 0) - Number(b.size || 0));
      return { file: matches[0], mimeType: rule.mime };
    }
  }
  return null;
}

function firstString(val: string | string[] | undefined): string {
  if (!val) return "";
  return Array.isArray(val) ? String(val[0] ?? "") : String(val);
}

export async function searchInternetArchive({
  query,
  decade,
  onlyPublicDomain,
  signal,
}: SearchMusicParams): Promise<SourceSearchOutcome> {
  const sourceId = "archive" as const;
  const sourceName = "Internet Archive" as const;

  try {
    const term = buildEffectiveQuery(query, decade).replace(/["()]/g, " ").trim();
    const parts = [`mediatype:audio`, `(${term})`];

    if (onlyPublicDomain) {
      parts.push(`licenseurl:*publicdomain*`);
    }

    // For 1900s-1950s with no explicit text query, scope to recordings from that decade
    if (!query.trim() && decade !== "all") {
      const startYear = Number(decade.slice(0, 4));
      if (startYear >= 1900) {
        parts.push(`year:[${startYear} TO ${startYear + 9}]`);
      }
    }

    const searchUrl =
      `https://archive.org/advancedsearch.php` +
      `?q=${encodeURIComponent(parts.join(" AND "))}` +
      `&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=date&fl[]=year&fl[]=licenseurl` +
      `&sort[]=downloads+desc&rows=10&page=1&output=json`;

    const res = await fetch(searchUrl, { signal });
    if (!res.ok) {
      return {
        sourceId,
        sourceName,
        results: [],
        error: `Internet Archive returned HTTP ${res.status}.`,
      };
    }

    const searchJson = (await res.json()) as {
      response?: { docs?: IaSearchDoc[] };
    };
    const docs = (searchJson.response?.docs ?? []).slice(0, 8);

    const metaOutcomes = await Promise.allSettled(
      docs.map(async (doc) => {
        const metaRes = await fetch(
          `https://archive.org/metadata/${encodeURIComponent(doc.identifier)}`,
          { signal },
        );
        if (!metaRes.ok) return null;
        const meta = (await metaRes.json()) as IaMetadataResponse;
        return { doc, meta };
      }),
    );

    const results: SearchTrack[] = [];
    for (const settled of metaOutcomes) {
      if (settled.status !== "fulfilled" || !settled.value) continue;
      const { doc, meta } = settled.value;
      if (!meta.d1 || !meta.dir || !meta.files) continue;

      const picked = pickBestIaAudioFile(meta.files);
      if (!picked?.file.name) continue;

      const lic = classifyIaLicense(doc.licenseurl || meta.metadata?.licenseurl);
      if (onlyPublicDomain && lic.license !== "Public domain") continue;

      const recordedYear = extractValidYear(
        doc.year ?? doc.date ?? meta.metadata?.year ?? meta.metadata?.date,
      );
      const encodedPath = picked.file.name
        .split("/")
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      const audioUrl = `https://${meta.d1}${meta.dir}/${encodedPath}`;
      const durationSec = Number(picked.file.length);

      results.push({
        id: `ia-${doc.identifier}-${picked.file.name}`,
        title: firstString(doc.title) || doc.identifier,
        composerOrArtist: firstString(doc.creator) || "Unknown",
        composedYear: "Unknown",
        recordedYear,
        decadeHint: resolveDecadeHint(decade),
        durationSeconds:
          Number.isFinite(durationSec) && durationSec > 0
            ? Math.round(durationSec)
            : null,
        audioUrl,
        mimeType: picked.mimeType,
        sourceId,
        sourceName,
        sourcePageUrl: `https://archive.org/details/${encodeURIComponent(doc.identifier)}`,
        license: lic.license,
        licenseLabel: lic.label,
        licenseNote: lic.note,
      });
    }

    return { sourceId, sourceName, results };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    return {
      sourceId,
      sourceName,
      results: [],
      error:
        error instanceof Error
          ? error.message
          : "Failed to query Internet Archive.",
    };
  }
}

interface OkfnMediaItem {
  id: number;
  date?: string;
  link?: string;
  source_url?: string;
  mime_type?: string;
  title?: { rendered?: string };
}

/**
 * Searches audio files published on `blog.okfn.org` via its WordPress REST API.
 * WordPress media items do not include structured per-track CC0/PD metadata,
 * so they are always labeled `Unverified`.
 */
export async function searchOkfnBlog({
  query,
  decade,
  onlyPublicDomain,
  signal,
}: SearchMusicParams): Promise<SourceSearchOutcome> {
  const sourceId = "okfn" as const;
  const sourceName = "OKFN Blog" as const;

  if (onlyPublicDomain) {
    return { sourceId, sourceName, results: [] };
  }

  try {
    const params = new URLSearchParams({
      media_type: "audio",
      per_page: "12",
    });
    if (query.trim()) {
      params.set("search", query.trim());
    }

    const res = await fetch(
      `https://blog.okfn.org/wp-json/wp/v2/media?${params.toString()}`,
      { signal },
    );
    if (!res.ok) {
      return {
        sourceId,
        sourceName,
        results: [],
        error: `OKFN Blog returned HTTP ${res.status}.`,
      };
    }

    const items = (await res.json()) as OkfnMediaItem[];
    const results: SearchTrack[] = [];

    for (const item of items) {
      if (!item.source_url || !isPlayableAudioMime(item.mime_type)) continue;

      const rawTitle = stripHtml(item.title?.rendered) || `OKFN audio #${item.id}`;
      const recordedYear = extractValidYear(item.date);

      results.push({
        id: `okfn-${item.id}`,
        title: rawTitle,
        composerOrArtist: "Unknown",
        composedYear: "Unknown",
        recordedYear,
        decadeHint: resolveDecadeHint(decade),
        durationSeconds: null,
        audioUrl: item.source_url,
        mimeType: item.mime_type || "audio/mpeg",
        sourceId,
        sourceName,
        sourcePageUrl: item.link || item.source_url,
        license: "Unverified",
        licenseLabel: "Unverified (no per-file license)",
        licenseNote:
          "OKFN Blog WordPress media lacks per-file CC0/Public Domain metadata.",
      });
    }

    return { sourceId, sourceName, results };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }
    return {
      sourceId,
      sourceName,
      results: [],
      error:
        error instanceof Error ? error.message : "Failed to query OKFN Blog.",
    };
  }
}

export async function searchAllMusicSources(
  params: SearchMusicParams,
): Promise<SourceSearchOutcome[]> {
  return Promise.all([
    searchWikimediaCommons(params),
    searchOpenverse(params),
    searchInternetArchive(params),
    searchOkfnBlog(params),
  ]);
}

export function isValidDecade(value: string | undefined): value is Decade {
  return Boolean(value && (DECADES as readonly string[]).includes(value));
}
