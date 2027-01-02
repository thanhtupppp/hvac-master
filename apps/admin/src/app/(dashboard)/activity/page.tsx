"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { auth } from "@/lib/firebase";
import {
  Activity,
  RefreshCw,
  UserPlus,
  Crown,
  CreditCard,
  ShieldOff,
  CloudUpload,
  Shield,
} from "lucide-react";

interface ActivityItem {
  id: string;
  type: string;
  title: string;
  description: string;
  actor: string;
  targetEmail: string | null;
  source: string;
  createdAt: string | null;
}

const FILTERS = [
  { value: "all", label: "Tất cả" },
  { value: "new_user", label: "Người dùng mới" },
  { value: "vip_request", label: "Yêu cầu VIP" },
  { value: "vip_granted", label: "Đã cấp VIP" },
  { value: "account_locked", label: "Khóa vi phạm" },
  { value: "device_reset", label: "Reset thiết bị" },
  { value: "vip_revoked", label: "Thu hồi VIP" },
  { value: "cdn_sync", label: "Đồng bộ CDN" },
];

const SOURCE_LABELS: Record<string, string> = {
  app_android: "Android App",
  app_web: "Web 1fix.io.vn",
  admin_web: "Admin Web",
  zalo_bot: "Zalo Bot",
  system: "Hệ thống",
};

function getTypeMeta(type: string) {
  switch (type) {
    case "new_user":
      return {
        icon: UserPlus,
        color: "text-[#38BDF8] bg-[#38BDF8]/15",
        label: "Đăng ký mới",
      };
    case "vip_request":
      return {
        icon: CreditCard,
        color: "text-amber-400 bg-amber-400/15",
        label: "Yêu cầu VIP",
      };
    case "vip_granted":
      return {
        icon: Crown,
        color: "text-emerald-400 bg-emerald-400/15",
        label: "Cấp VIP",
      };
    case "vip_revoked":
      return {
        icon: ShieldOff,
        color: "text-red-400 bg-red-400/15",
        label: "Thu hồi VIP",
      };
    case "account_locked":
      return {
        icon: ShieldOff,
        color: "text-red-500 bg-red-500/20",
        label: "Khóa vi phạm",
      };
    case "device_reset":
      return {
        icon: Shield,
        color: "text-amber-400 bg-amber-400/15",
        label: "Reset thiết bị",
      };
    case "cdn_sync":
      return {
        icon: CloudUpload,
        color: "text-purple-400 bg-purple-400/15",
        label: "CDN Sync",
      };
    default:
      return {
        icon: Shield,
        color: "text-muted-foreground bg-secondary",
        label: "Hệ thống",
      };
  }
}

function formatDateTime(iso: string | null) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
      hour: "2-digit",
      minute: "2-digit",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });
  } catch {
    return "—";
  }
}

export default function ActivityPage() {
  const [filter, setFilter] = useState("all");
  const [logs, setLogs] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const params = new URLSearchParams({ type: filter, limit: "100" });
      const res = await fetch(`/api/activity?${params}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không thể tải nhật ký.");
      setLogs(data.logs || []);
    } catch (err: unknown) {
      setError(
        err instanceof Error ? err.message : "Không thể tải lịch sử hoạt động.",
      );
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight flex items-center gap-2.5">
            <Activity className="h-6 w-6 text-[#38BDF8]" />
            Lịch sử hoạt động
          </h2>
          <p className="text-sm text-muted-foreground mt-1">
            Theo dõi người dùng mới, yêu cầu chuyển khoản VietQR, duyệt VIP (Web
            &amp; Zalo Bot) và đồng bộ CDN.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={loadLogs}
          disabled={loading}
        >
          <RefreshCw
            className={`h-4 w-4 mr-1.5 ${loading ? "animate-spin" : ""}`}
          />
          Làm mới
        </Button>
      </div>

      {/* Filter pills */}
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Button
            key={f.value}
            size="sm"
            variant={filter === f.value ? "default" : "outline"}
            onClick={() => setFilter(f.value)}
            className="rounded-full"
          >
            {f.label}
          </Button>
        ))}
      </div>

      {/* List */}
      <Card className="border-border bg-card">
        <CardContent className="p-0">
          {error ? (
            <div className="p-8 text-center text-red-400 text-sm">{error}</div>
          ) : loading ? (
            <div className="p-4 space-y-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full rounded-xl" />
              ))}
            </div>
          ) : logs.length === 0 ? (
            <div className="p-10 text-center text-muted-foreground text-sm">
              Chưa có hoạt động nào được ghi nhận.
            </div>
          ) : (
            <div className="divide-y divide-border">
              {logs.map((item) => {
                const meta = getTypeMeta(item.type);
                const Icon = meta.icon;
                return (
                  <div
                    key={item.id}
                    className="flex items-start gap-3.5 p-4 hover:bg-secondary/40 transition-colors"
                  >
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${meta.color}`}
                    >
                      <Icon className="h-4.5 w-4.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-white">
                          {item.title}
                        </span>
                        <Badge variant="outline" className="text-[11px]">
                          {SOURCE_LABELS[item.source] || item.source}
                        </Badge>
                      </div>
                      {item.description && (
                        <p className="text-xs text-muted-foreground mt-1 break-words">
                          {item.description}
                        </p>
                      )}
                      <div className="text-[11px] text-muted-foreground/80 mt-1.5">
                        {formatDateTime(item.createdAt)} • Bởi: {item.actor}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
