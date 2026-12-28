"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAppContext } from "@/components/AppContext";
import { isSessionValid } from "@/lib/google";

export default function TopNav() {
  const pathname = usePathname();
  const { driveSession } = useAppContext();
  const signedIn = isSessionValid(driveSession);

  return (
    <nav className="border-b border-zinc-200 bg-white/90 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/90">
      <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="text-sm font-bold tracking-tight text-zinc-900 dark:text-zinc-50"
          >
            Reels Clipper
          </Link>

          <div className="flex items-center gap-1">
            <Link
              href="/"
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                pathname === "/"
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              Trimmer
            </Link>
            <Link
              href="/search"
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                pathname === "/search"
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                  : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              Music Search
            </Link>
          </div>
        </div>

        <span className="hidden items-center gap-1.5 text-xs text-zinc-500 dark:text-zinc-400 sm:inline-flex">
          <span
            className={`h-2 w-2 rounded-full ${
              signedIn ? "bg-emerald-500" : "bg-zinc-400 dark:bg-zinc-600"
            }`}
          />
          {signedIn ? "Drive connected" : "Drive signed out"}
        </span>
      </div>
    </nav>
  );
}
