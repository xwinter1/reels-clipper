"use client";

import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import type { DrivePickedFile, DriveTokenSession } from "@/lib/google";
import type { Decade, LicenseStatus } from "@/types/clip";
import { titleFromFilename } from "@/types/clip";
import type { SearchTrack } from "@/types/search";

interface AppContextValue {
  driveSession: DriveTokenSession | null;
  setDriveSession: React.Dispatch<React.SetStateAction<DriveTokenSession | null>>;
  sessionExpired: boolean;
  setSessionExpired: React.Dispatch<React.SetStateAction<boolean>>;
  pickedDriveFiles: DrivePickedFile[];
  setPickedDriveFiles: React.Dispatch<React.SetStateAction<DrivePickedFile[]>>;
  activeDriveFileId: string | null;
  setActiveDriveFileId: React.Dispatch<React.SetStateAction<string | null>>;
  driveFileCacheRef: React.MutableRefObject<Map<string, File>>;

  sourceFile: File | null;
  sourceUrl: string | null;
  sourceOriginLabel: string;
  decade: Decade;
  setDecade: React.Dispatch<React.SetStateAction<Decade>>;
  title: string;
  setTitle: React.Dispatch<React.SetStateAction<string>>;
  sourceLink: string;
  setSourceLink: React.Dispatch<React.SetStateAction<string>>;
  license: LicenseStatus;
  setLicense: React.Dispatch<React.SetStateAction<LicenseStatus>>;
  startTime: number;
  setStartTime: React.Dispatch<React.SetStateAction<number>>;
  editorNotice: string | null;
  setEditorNotice: React.Dispatch<React.SetStateAction<string | null>>;

  loadEditorTrack: (params: {
    file: File;
    originLabel: string;
    title?: string;
    decade?: Decade;
    sourceLink?: string;
    license?: LicenseStatus;
    driveFileId?: string | null;
    notice?: string | null;
  }) => void;
  openSearchTrackInEditor: (file: File, track: SearchTrack) => void;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [driveSession, setDriveSession] = useState<DriveTokenSession | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [pickedDriveFiles, setPickedDriveFiles] = useState<DrivePickedFile[]>([]);
  const [activeDriveFileId, setActiveDriveFileId] = useState<string | null>(null);
  const driveFileCacheRef = useRef<Map<string, File>>(new Map());

  const [sourceFile, setSourceFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [sourceOriginLabel, setSourceOriginLabel] = useState<string>("Local file");
  const [decade, setDecade] = useState<Decade>("1920s");
  const [title, setTitle] = useState<string>("");
  const [sourceLink, setSourceLink] = useState<string>("");
  const [license, setLicense] = useState<LicenseStatus>("Unverified");
  const [startTime, setStartTime] = useState<number>(0);
  const [editorNotice, setEditorNotice] = useState<string | null>(null);

  const sourceUrlRef = useRef<string | null>(null);
  useEffect(() => {
    sourceUrlRef.current = sourceUrl;
  }, [sourceUrl]);

  useEffect(() => {
    return () => {
      if (sourceUrlRef.current) {
        URL.revokeObjectURL(sourceUrlRef.current);
      }
    };
  }, []);

  const loadEditorTrack: AppContextValue["loadEditorTrack"] = (params) => {
    const nextUrl = URL.createObjectURL(params.file);
    setSourceUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    setSourceFile(params.file);
    setSourceOriginLabel(params.originLabel);
    setActiveDriveFileId(params.driveFileId ?? null);
    setStartTime(0);
    setTitle(params.title ?? titleFromFilename(params.file.name));
    if (params.decade) setDecade(params.decade);
    setSourceLink(params.sourceLink ?? "");
    if (params.license) setLicense(params.license);
    setEditorNotice(params.notice ?? null);
  };

  const openSearchTrackInEditor = (file: File, track: SearchTrack) => {
    loadEditorTrack({
      file,
      originLabel: track.sourceName,
      title: track.title,
      decade: track.decadeHint,
      sourceLink: track.sourcePageUrl,
      license: track.license,
      driveFileId: null,
      notice: `Loaded "${track.title}" from ${track.sourceName} (${track.license} · ${track.licenseLabel}).`,
    });
  };

  return (
    <AppContext.Provider
      value={{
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
        openSearchTrackInEditor,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error("useAppContext must be used inside AppProvider.");
  }
  return ctx;
}
