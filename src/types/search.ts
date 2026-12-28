import type { Decade, LicenseStatus } from "@/types/clip";

export type SearchSourceId = "wikimedia" | "openverse" | "archive" | "okfn";

export interface SearchTrack {
  id: string;
  title: string;
  composerOrArtist: string;
  composedYear: string;
  recordedYear: string;
  decadeHint: Decade;
  durationSeconds: number | null;
  audioUrl: string;
  mimeType: string;
  sourceId: SearchSourceId;
  sourceName:
    | "Wikimedia Commons"
    | "Openverse"
    | "Internet Archive"
    | "OKFN Blog";
  sourcePageUrl: string;
  license: LicenseStatus;
  licenseLabel: string;
  licenseNote?: string;
}

export interface SourceSearchOutcome {
  sourceId: SearchSourceId;
  sourceName: SearchTrack["sourceName"];
  results: SearchTrack[];
  error?: string;
}

/**
 * Representative composers/terms for decades where original recordings are rare or absent,
 * used when the user searches by decade without entering a title or composer.
 */
export const DECADE_DEFAULT_QUERIES: Record<Decade, string> = {
  "1800s": "Beethoven",
  "1810s": "Schubert",
  "1820s": "Beethoven symphony",
  "1830s": "Chopin",
  "1840s": "Mendelssohn",
  "1850s": "Verdi",
  "1860s": "Brahms",
  "1870s": "Tchaikovsky",
  "1880s": "Dvorak",
  "1890s": "Debussy",
  "1900s": "Scott Joplin",
  "1910s": "ragtime",
  "1920s": "jazz 1920s",
  "1930s": "swing 1930s",
  "1940s": "big band 1940s",
  "1950s": "1950s jazz",
};
