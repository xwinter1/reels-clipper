"use client";

import React, { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAppContext } from "@/components/AppContext";
import { fetchSearchTrackAsFile } from "@/lib/audioFetch";
import { searchAllMusicSources } from "@/lib/musicSearch";
import { DECADES, Decade, formatTime } from "@/types/clip";
import type { SearchSourceId, SearchTrack, SourceSearchOutcome } from "@/types/search";

type SourceFilter = "all" | SearchSourceId;

function licenseBadgeClass(license: SearchTrack["license"]): string {
  if (license === "Public domain") {
    return "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200";
  }
  if (license === "Royalty-free") {
    return "border-sky-300 bg-sky-50 text-sky-900 dark:border-sky-800 dark:bg-sky-950/60 dark:text-sky-200";
  }
  return "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/60 dark:text-amber-200";
}

export default function MusicSearch() {
  const router = useRouter();
  const { openSearchTrackInEditor } = useAppContext();

  const searchAbortRef = useRef<AbortController | null>(null);
  const openAbortRef = useRef<AbortController | null>(null);

  const [decade, setDecade] = useState<Decade | "all">("1920s");
  const [query, setQuery] = useState("");
  const [onlyPublicDomain, setOnlyPublicDomain] = useState(true);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");

  const [isSearching, setIsSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [outcomes, setOutcomes] = useState<SourceSearchOutcome[]>([]);
  const [openingTrackId, setOpeningTrackId] = useState<string | null>(null);
  const [proxyPreviewIds, setProxyPreviewIds] = useState<Record<string, boolean>>({});
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const allTracks = useMemo(
    () => outcomes.flatMap((o) => o.results),
    [outcomes],
  );

  const filteredTracks = useMemo(() => {
    if (sourceFilter === "all") return allTracks;
    return allTracks.filter((t) => t.sourceId === sourceFilter);
  }, [allTracks, sourceFilter]);

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setErrorMessage(null);

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setErrorMessage("You appear to be offline. Reconnect to search music sources.");
      return;
    }

    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setIsSearching(true);
    setHasSearched(true);

    try {
      const nextOutcomes = await searchAllMusicSources({
        query,
        decade,
        onlyPublicDomain,
        signal: controller.signal,
      });
      setOutcomes(nextOutcomes);
      setProxyPreviewIds({});
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      setErrorMessage(
        error instanceof Error ? error.message : "Music search failed.",
      );
    } finally {
      if (searchAbortRef.current === controller) {
        searchAbortRef.current = null;
      }
      setIsSearching(false);
    }
  };

  const handleOpenInEditor = async (track: SearchTrack) => {
    if (openingTrackId) return;
    setErrorMessage(null);
    openAbortRef.current?.abort();
    const controller = new AbortController();
    openAbortRef.current = controller;
    setOpeningTrackId(track.id);

    try {
      const { file } = await fetchSearchTrackAsFile(track, controller.signal);
      openSearchTrackInEditor(file, track);
      router.push("/");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      setErrorMessage(
        error instanceof Error
          ? error.message
          : `Could not open "${track.title}" in editor.`,
      );
    } finally {
      if (openAbortRef.current === controller) {
        openAbortRef.current = null;
      }
      setOpeningTrackId(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <header className="flex flex-col gap-2 border-b border-zinc-200 pb-5 dark:border-zinc-800 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-amber-600 dark:text-amber-400">
            Reels Clipper · Music Search
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-zinc-900 dark:text-zinc-50 sm:text-3xl">
            Find Public-Domain &amp; CC0 Music
          </h1>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">
            Search Wikimedia Commons, Openverse, Internet Archive (including Musopen), and OKFN Blog by decade (1800s–1950s), title, or composer.
          </p>
        </div>
      </header>

      {/* Disclaimer & early-1800s guidance */}
      <div className="space-y-2 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
        <p>
          <strong>Not a legal guarantee:</strong> A license label from a source is not a
          guarantee. Both the <strong>composition</strong> and the{" "}
          <strong>recording</strong> must be copyright-free—check the original source page
          before publishing.
        </p>
        <p className="text-amber-900/90 dark:text-amber-300/90">
          Playable recordings from the early 1800s rarely exist. For older decades, results
          show later recordings of works composed in that era, with{" "}
          <strong>Composed</strong> and <strong>Recorded</strong> years listed separately
          (or marked <em>Unknown</em> rather than guessed).
        </p>
      </div>

      {/* Search form */}
      <form
        onSubmit={handleSearch}
        className="space-y-4 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950"
      >
        <div className="grid gap-4 sm:grid-cols-[180px_1fr_auto]">
          <div>
            <label
              htmlFor="search-decade"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              Decade (1800s–1950s)
            </label>
            <select
              id="search-decade"
              value={decade}
              onChange={(e) => setDecade(e.target.value as Decade | "all")}
              className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            >
              <option value="all">All (1800s–1950s)</option>
              {DECADES.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="search-query"
              className="block text-xs font-medium text-zinc-600 dark:text-zinc-400"
            >
              Title or composer (optional)
            </label>
            <input
              id="search-query"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. Beethoven, Moonlight Sonata, Scott Joplin, ragtime..."
              className="mt-1 w-full rounded-xl border border-zinc-300 bg-white px-3 py-2.5 text-sm text-zinc-900 focus:border-amber-500 focus:outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
            />
          </div>

          <div className="flex items-end">
            <button
              type="submit"
              disabled={isSearching}
              className="w-full rounded-xl bg-zinc-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200 sm:w-auto"
            >
              {isSearching ? "Searching..." : "Search"}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex cursor-pointer items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={onlyPublicDomain}
              onChange={(e) => setOnlyPublicDomain(e.target.checked)}
              className="h-4 w-4 rounded accent-amber-600"
            />
            Show only Public Domain / CC0 items
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              (uncheck to include Unverified / OKFN Blog)
            </span>
          </label>

          {hasSearched && (
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: `All (${allTracks.length})` },
                  ...outcomes.map((o) => ({
                    id: o.sourceId,
                    label: `${o.sourceName} (${o.results.length})`,
                  })),
                ] as Array<{ id: SourceFilter; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSourceFilter(tab.id)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                    sourceFilter === tab.id
                      ? "bg-amber-600 text-white"
                      : "border border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </form>

      {/* Per-source errors (if one source fails, others still show results) */}
      {outcomes.some((o) => o.error) && (
        <div className="space-y-2">
          {outcomes
            .filter((o) => o.error)
            .map((o) => (
              <div
                key={o.sourceId}
                role="status"
                className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-950 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
              >
                <strong>{o.sourceName}:</strong> {o.error} Other sources are still shown.
              </div>
            ))}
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

      {/* Results list */}
      {isSearching && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
          Searching Wikimedia Commons, Openverse, and Internet Archive...
        </div>
      )}

      {!isSearching && hasSearched && filteredTracks.length === 0 && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-8 text-center text-sm text-zinc-600 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-400">
          No matching tracks found. Try another composer/title, pick a different decade, or
          uncheck &ldquo;Show only Public Domain / CC0 items&rdquo; to inspect unverified
          results.
        </div>
      )}

      {!isSearching && filteredTracks.length > 0 && (
        <ul className="space-y-4">
          {filteredTracks.map((track) => {
            const useProxyPreview = Boolean(proxyPreviewIds[track.id]);
            const previewSrc = useProxyPreview
              ? `/api/audio-proxy?url=${encodeURIComponent(track.audioUrl)}`
              : track.audioUrl;
            const isOpening = openingTrackId === track.id;

            return (
              <li
                key={track.id}
                className="space-y-3 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-950"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                      {track.title}
                    </h2>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400">
                      Composer / Artist: {track.composerOrArtist}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1 text-xs text-zinc-500 dark:text-zinc-400">
                      <span>
                        <strong>Composed:</strong> {track.composedYear}
                      </span>
                      <span>
                        <strong>Recorded:</strong> {track.recordedYear}
                      </span>
                      {track.durationSeconds !== null && (
                        <span>
                          <strong>Duration:</strong> {formatTime(track.durationSeconds)}
                        </span>
                      )}
                      <span>
                        <strong>Source:</strong> {track.sourceName}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${licenseBadgeClass(
                        track.license,
                      )}`}
                    >
                      {track.license} · {track.licenseLabel}
                    </span>
                  </div>
                </div>

                {track.licenseNote && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    {track.licenseNote}
                  </p>
                )}

                <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                  <audio
                    controls
                    preload="none"
                    src={previewSrc}
                    onError={() => {
                      if (!useProxyPreview) {
                        setProxyPreviewIds((prev) => ({
                          ...prev,
                          [track.id]: true,
                        }));
                      }
                    }}
                    className="h-10 w-full sm:max-w-md"
                  />

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <a
                      href={track.sourcePageUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-xl border border-zinc-300 bg-white px-3.5 py-2 text-xs font-medium text-zinc-800 transition hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-200 dark:hover:bg-zinc-800"
                    >
                      Original page
                    </a>

                    <button
                      type="button"
                      disabled={Boolean(openingTrackId)}
                      onClick={() => void handleOpenInEditor(track)}
                      className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-amber-500 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {isOpening ? "Loading track..." : "Open in Editor"}
                    </button>
                    {isOpening && (
                      <button
                        type="button"
                        onClick={() => openAbortRef.current?.abort()}
                        className="text-xs font-medium text-amber-600 hover:underline dark:text-amber-400"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
