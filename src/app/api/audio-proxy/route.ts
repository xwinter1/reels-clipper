import { NextRequest, NextResponse } from "next/server";
import { isAllowedAudioProxyUrl } from "@/lib/allowedAudioHosts";

export const maxDuration = 60;

const MAX_REDIRECTS = 5;

export async function GET(request: NextRequest) {
  const rawUrl = request.nextUrl.searchParams.get("url");
  if (!rawUrl) {
    return NextResponse.json({ error: "Missing url query parameter." }, { status: 400 });
  }

  let currentUrl = isAllowedAudioProxyUrl(rawUrl);
  if (!currentUrl) {
    return NextResponse.json(
      { error: "Target URL host is not in the allowed music sources list." },
      { status: 403 },
    );
  }

  let upstream: Response | null = null;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await fetch(currentUrl.toString(), {
      method: "GET",
      redirect: "manual",
      headers: {
        "User-Agent": "ReelsClipper/1.0 (audio-proxy)",
      },
      signal: request.signal,
    });

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location");
      if (!location) {
        return NextResponse.json(
          { error: "Upstream redirect missing Location header." },
          { status: 502 },
        );
      }
      const nextResolved = new URL(location, currentUrl).toString();
      const validatedNext = isAllowedAudioProxyUrl(nextResolved);
      if (!validatedNext) {
        return NextResponse.json(
          { error: "Redirect target host is not in the allowed music sources list." },
          { status: 403 },
        );
      }
      currentUrl = validatedNext;
      continue;
    }

    upstream = res;
    break;
  }

  if (!upstream) {
    return NextResponse.json({ error: "Too many upstream redirects." }, { status: 502 });
  }

  if (!upstream.ok || !upstream.body) {
    return NextResponse.json(
      { error: `Upstream audio host returned HTTP ${upstream.status}.` },
      { status: upstream.status >= 400 ? upstream.status : 502 },
    );
  }

  const contentType = upstream.headers.get("content-type") || "application/octet-stream";
  if (contentType.toLowerCase().includes("text/html")) {
    return NextResponse.json(
      { error: "Upstream returned an HTML page instead of an audio stream." },
      { status: 502 },
    );
  }

  const responseHeaders = new Headers();
  responseHeaders.set("Content-Type", contentType);
  const contentLength = upstream.headers.get("content-length");
  if (contentLength) {
    responseHeaders.set("Content-Length", contentLength);
  }
  responseHeaders.set("Cache-Control", "no-store");

  return new NextResponse(upstream.body, {
    status: 200,
    headers: responseHeaders,
  });
}
