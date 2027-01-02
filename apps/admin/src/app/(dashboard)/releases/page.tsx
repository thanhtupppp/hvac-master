"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { auth } from "@/lib/firebase";
import { publishCatalogToCdn } from "@/lib/publish-catalog";
import {
  Smartphone,
  CloudUpload,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Loader2,
  Database,
} from "lucide-react";

interface ReleaseManifest {
  latestVersion: string;
  latestBuild: number;
  apkUrl: string;
  changelog: string;
  forceUpdate: boolean;
  publishedAt?: string;
}

interface CatalogMeta {
  version?: number;
  updatedAt?: string;
  articleCount?: number;
  brandCount?: number;
}

export default function ReleasesPage() {
  const [loading, setLoading] = useState(true);
  const [savingRelease, setSavingRelease] = useState(false);
  const [publishingCatalog, setPublishingCatalog] = useState(false);
  const [uploadingApk, setUploadingApk] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  const [manifestUrl, setManifestUrl] = useState(
    "https://cdn.1fix.io.vn/releases/latest.json",
  );
  const [catalogUrl, setCatalogUrl] = useState(
    "https://cdn.1fix.io.vn/data/catalog.json",
  );
  const [catalogMeta, setCatalogMeta] = useState<CatalogMeta | null>(null);
  const [currentRelease, setCurrentRelease] = useState<ReleaseManifest | null>(
    null,
  );

  // Form fields
  const [latestVersion, setLatestVersion] = useState("1.0.1");
  const [latestBuild, setLatestBuild] = useState("2");
  const [apkUrl, setApkUrl] = useState(
    "https://cdn.1fix.io.vn/releases/1fix-latest.apk",
  );
  const [changelog, setChangelog] = useState("");
  const [forceUpdate, setForceUpdate] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const res = await fetch("/api/releases", {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Không thể tải trạng thái CDN.");
      }

      setManifestUrl(data.manifestUrl);
      setCatalogUrl(data.catalogUrl);
      setCatalogMeta(data.catalogMeta);
      setCurrentRelease(data.release);

      if (data.release) {
        setLatestVersion(data.release.latestVersion || "1.0.0");
        setLatestBuild(String(data.release.latestBuild ?? 1));
        setApkUrl(data.release.apkUrl || data.defaultApkUrl);
        setChangelog(data.release.changelog || "");
        setForceUpdate(Boolean(data.release.forceUpdate));
      } else if (data.defaultApkUrl) {
        setApkUrl(data.defaultApkUrl);
      }
    } catch (error: unknown) {
      setFeedback({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Không thể kết nối API phát hành.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  const handlePublishRelease = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRelease(true);
    setFeedback(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Vui lòng đăng nhập lại.");

      const res = await fetch("/api/releases", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          latestVersion,
          latestBuild: Number(latestBuild),
          apkUrl,
          changelog,
          forceUpdate,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Xuất bản thất bại.");
      }

      setCurrentRelease(data.release);
      setFeedback({
        type: "success",
        text: `Đã phát hành 1Fix v${data.release.latestVersion} (build ${data.release.latestBuild}) lên Cloudflare R2!`,
      });
    } catch (error: unknown) {
      setFeedback({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Không thể cập nhật releases/latest.json.",
      });
    } finally {
      setSavingRelease(false);
    }
  };

  const handleApkFileSelect = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".apk")) {
      setFeedback({
        type: "error",
        text: "Vui lòng chọn file cài đặt Android có đuôi .apk.",
      });
      return;
    }

    setUploadingApk(true);
    setUploadProgress(0);
    setFeedback(null);

    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Vui lòng đăng nhập lại.");

      const presignRes = await fetch("/api/releases/presign", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ filename: "1fix-latest.apk" }),
      });
      const presignData = await presignRes.json();
      if (!presignRes.ok || !presignData.uploadUrl) {
        throw new Error(presignData.error || "Không tạo được link upload R2.");
      }

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", presignData.uploadUrl);
        xhr.setRequestHeader(
          "Content-Type",
          "application/vnd.android.package-archive",
        );
        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            setUploadProgress(Math.round((evt.loaded / evt.total) * 100));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            resolve();
          } else {
            reject(
              new Error(
                `R2 từ chối upload (HTTP ${xhr.status}). Kiểm tra CORS bucket hvac-media đã cho phép PUT từ https://admin.1fix.io.vn chưa.`,
              ),
            );
          }
        };
        xhr.onerror = () => {
          reject(
            new Error(
              "Lỗi mạng hoặc CORS khi upload thẳng lên Cloudflare R2. Hãy thêm https://admin.1fix.io.vn + method PUT vào R2 CORS Policy.",
            ),
          );
        };
        xhr.send(file);
      });

      setApkUrl(presignData.publicUrl);
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      setFeedback({
        type: "success",
        text: `Đã upload ${file.name} (${sizeMb} MB) lên ${presignData.publicUrl}! Bây giờ bạn bấm "Phát hành lên cdn.1fix.io.vn" bên dưới.`,
      });
    } catch (error: unknown) {
      setFeedback({
        type: "error",
        text:
          error instanceof Error ? error.message : "Upload APK lên R2 thất bại.",
      });
    } finally {
      setUploadingApk(false);
    }
  };

  const handlePublishCatalog = async () => {
    setPublishingCatalog(true);
    setFeedback(null);
    try {
      const res = await publishCatalogToCdn();
      setCatalogMeta({
        version: res.version,
        updatedAt: new Date(res.version).toISOString(),
        articleCount: res.articleCount,
        brandCount: res.brandCount,
      });
      setFeedback({
        type: "success",
        text: `Đã xuất catalog.json (${res.articleCount} bài viết, ${res.brandCount} hãng) lên cdn.1fix.io.vn!`,
      });
    } catch (error: unknown) {
      setFeedback({
        type: "error",
        text:
          error instanceof Error ? error.message : "Đồng bộ catalog thất bại.",
      });
    } finally {
      setPublishingCatalog(false);
    }
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-3xl font-bold tracking-tight text-white">
            Phát hành 1Fix &amp; Đồng bộ CDN
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Quản lý dữ liệu offline (`catalog.json`) và thông báo tự cập nhật
            APK Android trên Cloudflare R2 (`cdn.1fix.io.vn`).
          </p>
        </div>
        <Button
          variant="outline"
          onClick={loadStatus}
          disabled={loading}
          className="border-border"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          Làm mới trạng thái
        </Button>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2.5 rounded-xl border p-4 text-sm ${
            feedback.type === "success"
              ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
              : "bg-red-500/10 border-red-500/30 text-red-400"
          }`}
        >
          {feedback.type === "success" ? (
            <CheckCircle2 className="h-5 w-5 shrink-0" />
          ) : (
            <AlertCircle className="h-5 w-5 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Card 1: Đồng bộ catalog.json */}
      <Card className="border-border bg-card">
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-[#38BDF8]">
              <Database className="h-5 w-5" />
            </div>
            <div>
              <CardTitle className="text-lg">
                Dữ liệu tra cứu Offline (catalog.json)
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                App Android &amp; Web PWA tải file này từ Cloudflare CDN miễn
                phí 100% thay vì đọc Firestore trực tiếp.
              </p>
            </div>
          </div>
          <Button
            onClick={handlePublishCatalog}
            disabled={publishingCatalog}
            className="rounded-full bg-primary hover:bg-[#0284C7] text-white"
          >
            {publishingCatalog ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <CloudUpload className="h-4 w-4" />
            )}
            {publishingCatalog ? "Đang xuất..." : "Đồng bộ catalog.json ngay"}
          </Button>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3 pt-2">
          <div className="rounded-xl bg-[#181A20] border border-border p-4">
            <div className="text-xs text-muted-foreground">Số bài viết</div>
            <div className="text-2xl font-bold text-white mt-1">
              {catalogMeta ? catalogMeta.articleCount : "—"}
            </div>
          </div>
          <div className="rounded-xl bg-[#181A20] border border-border p-4">
            <div className="text-xs text-muted-foreground">Số hãng</div>
            <div className="text-2xl font-bold text-white mt-1">
              {catalogMeta ? catalogMeta.brandCount : "—"}
            </div>
          </div>
          <div className="rounded-xl bg-[#181A20] border border-border p-4">
            <div className="text-xs text-muted-foreground">
              Cập nhật lần cuối
            </div>
            <div className="text-sm font-medium text-[#38BDF8] mt-1.5">
              {catalogMeta?.updatedAt
                ? new Date(catalogMeta.updatedAt).toLocaleString("vi-VN")
                : "Chưa xuất bản"}
            </div>
            <a
              href={catalogUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-[#38BDF8] mt-1"
            >
              Mở catalog.json <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </CardContent>
      </Card>

      {/* Card 2: Phát hành bản cập nhật Android APK */}
      <Card className="border-border bg-card">
        <CardHeader>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
                <Smartphone className="h-5 w-5" />
              </div>
              <div>
                <CardTitle className="text-lg">
                  Phát hành bản cập nhật Android APK (releases/latest.json)
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Khi tăng Build Number lớn hơn bản cài trên máy, app 1Fix
                  Android sẽ tự hiện hộp thoại báo cập nhật.
                </p>
              </div>
            </div>
            {currentRelease && (
              <span className="rounded-full bg-emerald-500/15 border border-emerald-500/30 px-3 py-1 text-xs font-medium text-emerald-400">
                Đang live: v{currentRelease.latestVersion} (build{" "}
                {currentRelease.latestBuild})
              </span>
            )}
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={handlePublishRelease} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="latestVersion">
                  Phiên bản mới (latestVersion)
                </Label>
                <Input
                  id="latestVersion"
                  value={latestVersion}
                  onChange={(e) => setLatestVersion(e.target.value)}
                  placeholder="1.0.1"
                  required
                  className="bg-[#181A20] border-border"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="latestBuild">
                  Build Number (latestBuild — số nguyên tăng dần)
                </Label>
                <Input
                  id="latestBuild"
                  type="number"
                  min={1}
                  value={latestBuild}
                  onChange={(e) => setLatestBuild(e.target.value)}
                  placeholder="2"
                  required
                  className="bg-[#181A20] border-border"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="apkUrl">Đường dẫn tải APK (trên R2 CDN)</Label>
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-primary/40 bg-primary/15 px-3.5 py-1.5 text-xs font-semibold text-[#38BDF8] hover:bg-primary/25 transition-colors">
                  {uploadingApk ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CloudUpload className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {uploadingApk
                      ? `Đang tải lên R2 (${uploadProgress}%)...`
                      : "Upload file .apk trực tiếp lên R2"}
                  </span>
                  <input
                    type="file"
                    accept=".apk,application/vnd.android.package-archive"
                    className="hidden"
                    disabled={uploadingApk || savingRelease}
                    onChange={handleApkFileSelect}
                  />
                </label>
              </div>
              {uploadingApk && (
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#181A20] border border-border">
                  <div
                    className="h-full bg-[#38BDF8] transition-all duration-200"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              )}
              <Input
                id="apkUrl"
                type="url"
                value={apkUrl}
                onChange={(e) => setApkUrl(e.target.value)}
                placeholder="https://cdn.1fix.io.vn/releases/1fix-latest.apk"
                required
                className="bg-[#181A20] border-border"
              />
              <p className="text-xs text-muted-foreground">
                Bấm <strong>Upload file .apk trực tiếp lên R2</strong> để đẩy
                thẳng file APK (30–100MB+) lên <code>releases/1fix-latest.apk</code>{" "}
                không qua giới hạn dung lượng Vercel, sau đó bấm Phát hành.
              </p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="changelog">Ghi chú thay đổi (Changelog)</Label>
              <textarea
                id="changelog"
                rows={4}
                value={changelog}
                onChange={(e) => setChangelog(e.target.value)}
                placeholder="- Cập nhật bộ mã lỗi mới&#10;- Tối ưu tốc độ tìm kiếm"
                className="w-full rounded-xl border border-border bg-[#181A20] px-3 py-2 text-sm text-white placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
              />
            </div>

            <div className="flex items-center space-x-2">
              <Checkbox
                id="forceUpdate"
                checked={forceUpdate}
                onCheckedChange={(checked) => setForceUpdate(checked === true)}
              />
              <Label htmlFor="forceUpdate" className="cursor-pointer text-sm">
                Bắt buộc cập nhật (ẩn nút &quot;Để sau&quot; trên máy Android)
              </Label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-border">
              <a
                href={manifestUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-[#38BDF8]"
              >
                Xem file releases/latest.json hiện tại{" "}
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
              <Button
                type="submit"
                disabled={savingRelease}
                className="rounded-full bg-primary hover:bg-[#0284C7] text-white px-6"
              >
                {savingRelease ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CloudUpload className="h-4 w-4" />
                )}
                {savingRelease
                  ? "Đang phát hành..."
                  : "Phát hành lên cdn.1fix.io.vn"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
