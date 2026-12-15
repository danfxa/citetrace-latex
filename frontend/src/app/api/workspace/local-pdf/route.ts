import { NextRequest, NextResponse } from "next/server";
import { createReadStream } from "fs";
import { stat } from "fs/promises";
import path from "path";
import { Readable } from "stream";

/**
 * Streams a PDF directly from a local filesystem path with full HTTP Range
 * (`206 Partial Content`) and `ETag` (`304 Not Modified`) support so pdf.js
 * can fetch pages incrementally without loading huge PDFs into RAM.
 */
export async function GET(req: NextRequest) {
  const filePath = req.nextUrl.searchParams.get("path");
  if (!filePath) {
    return NextResponse.json(
      { error: "Missing path parameter" },
      { status: 400 }
    );
  }

  const resolved = path.resolve(filePath);
  if (!resolved.toLowerCase().endsWith(".pdf")) {
    return NextResponse.json(
      { error: "Only .pdf files can be served via this endpoint" },
      { status: 400 }
    );
  }

  try {
    const fileStat = await stat(resolved);
    if (!fileStat.isFile()) {
      return NextResponse.json(
        { error: "Target is not a file" },
        { status: 404 }
      );
    }

    const totalSize = fileStat.size;
    const etag = `W/"${totalSize}-${Math.floor(fileStat.mtimeMs)}"`;
    const safeName = encodeURIComponent(path.basename(resolved));

    if (req.headers.get("if-none-match") === etag) {
      return new NextResponse(null, {
        status: 304,
        headers: {
          ETag: etag,
          "Cache-Control": "private, max-age=3600, must-revalidate",
        },
      });
    }

    const rangeHeader = req.headers.get("range");
    if (rangeHeader) {
      const match = /bytes=(\d*)-(\d*)/.exec(rangeHeader);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        const end = match[2]
          ? Math.min(parseInt(match[2], 10), totalSize - 1)
          : totalSize - 1;

        if (start >= totalSize || end < start) {
          return new NextResponse(null, {
            status: 416,
            headers: { "Content-Range": `bytes */${totalSize}` },
          });
        }

        const chunkSize = end - start + 1;
        const nodeStream = createReadStream(resolved, { start, end });
        const webStream = Readable.toWeb(nodeStream) as ReadableStream;

        return new NextResponse(webStream, {
          status: 206,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Range": `bytes ${start}-${end}/${totalSize}`,
            "Accept-Ranges": "bytes",
            "Content-Length": String(chunkSize),
            "Content-Disposition": `inline; filename*=UTF-8''${safeName}`,
            ETag: etag,
            "Cache-Control": "private, max-age=3600, must-revalidate",
          },
        });
      }
    }

    const nodeStream = createReadStream(resolved);
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;

    return new NextResponse(webStream, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Accept-Ranges": "bytes",
        "Content-Length": String(totalSize),
        "Content-Disposition": `inline; filename*=UTF-8''${safeName}`,
        ETag: etag,
        "Cache-Control": "private, max-age=3600, must-revalidate",
      },
    });
  } catch {
    return NextResponse.json(
      { error: `File PDF tidak dapat dibaca di path: ${filePath}` },
      { status: 404 }
    );
  }
}
