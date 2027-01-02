import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/firebase-admin";
import { createR2PresignedPutUrl } from "@/lib/r2";

/**
 * POST /api/releases/presign
 * Admin-only. Returns a 15-minute Cloudflare R2 Presigned PUT URL
 * so the browser can upload large .apk files (30-150MB+) directly to R2
 * without hitting Vercel's 4.5MB serverless body limit.
 */
export async function POST(req: Request) {
  try {
    try {
      await requireAdmin(req);
    } catch (authError: unknown) {
      const err = authError as { message?: string; status?: number };
      return NextResponse.json(
        { error: err.message || "Unauthorized access." },
        { status: err.status || 401 },
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      filename?: string;
    };

    const rawName = (body.filename || "1fix-latest.apk").trim();
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, "_");
    const finalName = safeName.toLowerCase().endsWith(".apk")
      ? safeName
      : "1fix-latest.apk";

    const result = await createR2PresignedPutUrl({
      key: `releases/${finalName}`,
      contentType: "application/vnd.android.package-archive",
      cacheControl: "public, max-age=300",
      expiresInSeconds: 900,
    });

    return NextResponse.json(result);
  } catch (error: unknown) {
    console.error("POST /api/releases/presign error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Không thể tạo link upload R2.",
      },
      { status: 500 },
    );
  }
}
