import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/firebase-admin";
import { getR2Config, uploadToR2 } from "@/lib/r2";

export interface ReleaseManifest {
  latestVersion: string;
  latestBuild: number;
  apkUrl: string;
  changelog: string;
  forceUpdate: boolean;
  publishedAt?: string;
}

export async function GET(req: Request) {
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

    const { publicUrl } = getR2Config();
    const manifestUrl = `${publicUrl}/releases/latest.json`;
    const catalogUrl = `${publicUrl}/data/catalog.json`;

    let release: ReleaseManifest | null = null;
    try {
      const res = await fetch(`${manifestUrl}?t=${Date.now()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        release = (await res.json()) as ReleaseManifest;
      }
    } catch {
      release = null;
    }

    let catalogMeta: {
      version?: number;
      updatedAt?: string;
      articleCount?: number;
      brandCount?: number;
    } | null = null;

    try {
      const res = await fetch(`${catalogUrl}?t=${Date.now()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json()) as {
          version?: number;
          updatedAt?: string;
          articles?: unknown[];
          brands?: unknown[];
        };
        catalogMeta = {
          version: data.version,
          updatedAt: data.updatedAt,
          articleCount: Array.isArray(data.articles) ? data.articles.length : 0,
          brandCount: Array.isArray(data.brands) ? data.brands.length : 0,
        };
      }
    } catch {
      catalogMeta = null;
    }

    return NextResponse.json({
      release,
      manifestUrl,
      defaultApkUrl: `${publicUrl}/releases/1fix-latest.apk`,
      catalogUrl,
      catalogMeta,
    });
  } catch (error: unknown) {
    console.error("GET /api/releases error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Không thể đọc thông tin phát hành.",
      },
      { status: 500 },
    );
  }
}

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

    const body = (await req.json()) as Partial<ReleaseManifest>;
    const latestVersion = (body.latestVersion || "").trim();
    const latestBuild = Number(body.latestBuild);
    const apkUrl = (body.apkUrl || "").trim();
    const changelog = (body.changelog || "").trim();
    const forceUpdate = Boolean(body.forceUpdate);

    if (!latestVersion) {
      return NextResponse.json(
        { error: "Vui lòng nhập số phiên bản (ví dụ: 1.0.1)." },
        { status: 400 },
      );
    }
    if (!Number.isInteger(latestBuild) || latestBuild < 1) {
      return NextResponse.json(
        { error: "Build number phải là số nguyên >= 1." },
        { status: 400 },
      );
    }
    if (!apkUrl || !/^https?:\/\//i.test(apkUrl)) {
      return NextResponse.json(
        { error: "Đường dẫn tải APK phải là URL hợp lệ (https://...)." },
        { status: 400 },
      );
    }

    const payload: ReleaseManifest = {
      latestVersion,
      latestBuild,
      apkUrl,
      changelog,
      forceUpdate,
      publishedAt: new Date().toISOString(),
    };

    const url = await uploadToR2({
      key: "releases/latest.json",
      body: JSON.stringify(payload, null, 2),
      contentType: "application/json; charset=utf-8",
      cacheControl: "public, max-age=60",
    });

    return NextResponse.json({
      url,
      release: payload,
    });
  } catch (error: unknown) {
    console.error("POST /api/releases error:", error);
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Xuất releases/latest.json lên Cloudflare R2 thất bại.",
      },
      { status: 500 },
    );
  }
}
