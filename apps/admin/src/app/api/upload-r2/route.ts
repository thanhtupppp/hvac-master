import crypto from "crypto";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/firebase-admin";
import { uploadToR2 } from "@/lib/r2";

type UploadType = "image" | "pdf" | "video";

const UPLOAD_RULES: Record<
  UploadType,
  { folder: string; maxBytes: number; allowedMimes: string[] }
> = {
  image: {
    folder: "articles",
    maxBytes: 10 * 1024 * 1024, // 10 MB
    allowedMimes: [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
      "image/svg+xml",
    ],
  },
  pdf: {
    folder: "documents",
    maxBytes: 25 * 1024 * 1024, // 25 MB
    allowedMimes: ["application/pdf"],
  },
  video: {
    folder: "videos",
    maxBytes: 50 * 1024 * 1024, // 50 MB
    allowedMimes: ["video/mp4", "video/webm", "video/quicktime"],
  },
};

function isUploadType(value: unknown): value is UploadType {
  return value === "image" || value === "pdf" || value === "video";
}

function sanitizeExtension(fileName: string, mime: string): string {
  const rawExt = fileName.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (rawExt && rawExt.length <= 5) return rawExt;
  const fallback: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/svg+xml": "svg",
    "application/pdf": "pdf",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
  };
  return fallback[mime] ?? "bin";
}

export async function POST(req: Request) {
  try {
    try {
      await requireAdmin(req);
    } catch (authError: unknown) {
      const err = authError as { message?: string; status?: number };
      return NextResponse.json(
        { error: err.message || "Unauthorized access." },
        { status: err.status || 401 }
      );
    }

    const formData = await req.formData().catch(() => null);
    if (!formData) {
      return NextResponse.json(
        { error: "Dữ liệu form không hợp lệ." },
        { status: 400 }
      );
    }

    const file = formData.get("file");
    const type = formData.get("type");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "Thiếu tệp tải lên." },
        { status: 400 }
      );
    }

    if (!isUploadType(type)) {
      return NextResponse.json(
        { error: "Loại tệp không hợp lệ (image | pdf | video)." },
        { status: 400 }
      );
    }

    const rule = UPLOAD_RULES[type];

    if (file.size > rule.maxBytes) {
      return NextResponse.json(
        {
          error: `Dung lượng tệp vượt quá giới hạn (${rule.maxBytes / (1024 * 1024)}MB).`,
        },
        { status: 413 }
      );
    }

    if (file.type && !rule.allowedMimes.includes(file.type)) {
      return NextResponse.json(
        { error: `Định dạng tệp không được hỗ trợ (${file.type}).` },
        { status: 415 }
      );
    }

    const ext = sanitizeExtension(file.name, file.type);
    const uniqueName = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${ext}`;
    const key = `${rule.folder}/${uniqueName}`;
    const buffer = Buffer.from(await file.arrayBuffer());

    const url = await uploadToR2({
      key,
      body: buffer,
      contentType: file.type || "application/octet-stream",
    });

    return NextResponse.json({ url, key });
  } catch (error: unknown) {
    console.error("Error uploading to Cloudflare R2:", error);
    const message =
      error instanceof Error && error.message.includes("Cloudflare R2")
        ? error.message
        : "Tải tệp lên Cloudflare R2 thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
