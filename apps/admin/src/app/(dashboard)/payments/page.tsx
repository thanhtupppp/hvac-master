"use client";

import { useState, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { usePayments, usePaymentsAnalytics } from "@/hooks";
import {
  CreditCard,
  TrendingUp,
  Users,
  Clock,
  RefreshCw,
  Search,
  RotateCcw,
  CheckCircle,
  XCircle,
  Download,
  TrendingDown,
  Gift,
} from "lucide-react";
import { format } from "date-fns";
import { vi } from "date-fns/locale";
import type { Payment } from "@/types";

type FilterType =
  | "all"
  | "active"
  | "expired"
  | "cancelled"
  | "refunded"
  | "pending";

const STATUS_LABELS: Record<string, string> = {
  active: "Đang hoạt động",
  pending: "Chờ xử lý",
  expired: "Hết hạn",
  cancelled: "Đã hủy",
  refunded: "Đã hoàn tiền",
};

const STATUS_VARIANTS: Record<
  string,
  "default" | "secondary" | "destructive" | "outline"
> = {
  active: "default",
  pending: "secondary",
  expired: "outline",
  cancelled: "destructive",
  refunded: "destructive",
};

const vndFormatter = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
  maximumFractionDigits: 0,
});

function formatDate(timestamp: any) {
  if (!timestamp) return "—";
  try {
    let date: Date;
    if (typeof timestamp?.toDate === "function") {
      date = timestamp.toDate();
    } else if (
      typeof timestamp === "object" &&
      (typeof timestamp._seconds === "number" ||
        typeof timestamp.seconds === "number")
    ) {
      date = new Date((timestamp._seconds ?? timestamp.seconds) * 1000);
    } else {
      date = new Date(timestamp);
    }
    if (Number.isNaN(date.getTime())) return "—";
    return format(date, "dd/MM/yyyy HH:mm", { locale: vi });
  } catch {
    return "—";
  }
}

function formatVND(amount: number) {
  if (!amount) return "—";
  return vndFormatter.format(amount);
}

const filterTabs: { label: string; value: FilterType }[] = [
  { label: "Tất cả", value: "all" },
  { label: "Đang active", value: "active" },
  { label: "Chờ xử lý", value: "pending" },
  { label: "Hết hạn", value: "expired" },
  { label: "Đã hủy", value: "cancelled" },
];

export default function PaymentsPage() {
  const [filter, setFilter] = useState<FilterType>("all");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // Sync modal state
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [syncToken, setSyncToken] = useState("");
  const [syncProductId, setSyncProductId] = useState("");
  const [syncUserId, setSyncUserId] = useState("");
  const [syncUserEmail, setSyncUserEmail] = useState("");
  const [syncType, setSyncType] = useState<"subscription" | "inapp">(
    "subscription",
  );
  const [isSyncing, setIsSyncing] = useState(false);

  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [isExporting, setIsExporting] = useState(false);

  const {
    payments,
    stats,
    total,
    isLoading: isPaymentsLoading,
    error,
    refetch,
    syncPayment,
    updatePaymentStatus,
  } = usePayments({ filter, search });
  const { analytics, isLoading: isAnalyticsLoading } = usePaymentsAnalytics();

  const handleSearch = useCallback(
    () => setSearch(searchInput.trim()),
    [searchInput],
  );
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleSearch();
  };

  const handleSync = async () => {
    if (!syncToken || !syncProductId) {
      alert("Vui lòng nhập Purchase Token và Product ID.");
      return;
    }
    setIsSyncing(true);
    try {
      const result = await syncPayment({
        purchaseToken: syncToken,
        productId: syncProductId,
        purchaseType: syncType,
        userId: syncUserId || undefined,
        userEmail: syncUserEmail || undefined,
      });
      alert(
        `✅ Sync thành công! Order: ${result.orderId}, Trạng thái: ${result.status}`,
      );
      setShowSyncModal(false);
      setSyncToken("");
      setSyncProductId("");
      setSyncUserId("");
      setSyncUserEmail("");
    } catch (err: any) {
      alert("❌ Lỗi: " + err.message);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleStatusChange = async (id: string, status: Payment["status"]) => {
    if (!confirm(`Xác nhận đổi trạng thái sang "${STATUS_LABELS[status]}"?`))
      return;
    setActionLoading(id);
    try {
      await updatePaymentStatus(id, status);
    } catch (err: any) {
      alert("Lỗi: " + err.message);
    } finally {
      setActionLoading(null);
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    try {
      const { auth } = await import("@/lib/firebase");
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        alert("Bạn cần đăng nhập để export.");
        return;
      }
      const params = new URLSearchParams();
      if (filter !== "all") params.set("status", filter);
      if (dateFrom) params.set("from", new Date(dateFrom).toISOString());
      if (dateTo) {
        // include the whole "to" day
        const end = new Date(dateTo);
        end.setHours(23, 59, 59, 999);
        params.set("to", end.toISOString());
      }
      const res = await fetch(`/api/payments/export?${params}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `payments-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(a.href);
    } catch (err: any) {
      alert("Export lỗi: " + err.message);
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <>
      <div className="flex items-center justify-between">
        <h2 className="text-3xl font-bold tracking-tight">
          Quản lý thanh toán
        </h2>
        <div className="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleExport}
            disabled={isExporting}
          >
            <Download className="h-4 w-4 mr-2" />
            {isExporting ? "Đang export..." : "Export CSV"}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowSyncModal(true)}
          >
            <RotateCcw className="h-4 w-4 mr-2" />
            Sync thủ công
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={refetch}
            disabled={isPaymentsLoading}
          >
            <RefreshCw
              className={`h-4 w-4 mr-2 ${isPaymentsLoading ? "animate-spin" : ""}`}
            />
            Làm mới
          </Button>
        </div>
      </div>

      {/* Analytics Cards */}
      {isAnalyticsLoading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5 mt-6">
          {Array.from({ length: 5 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="pt-6">
                <Skeleton className="h-8 w-24 mb-2" />
                <Skeleton className="h-4 w-16" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : analytics ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-5 mt-6">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">MRR</CardTitle>
              <TrendingUp className="h-4 w-4 text-green-500" />
            </CardHeader>
            <CardContent>
              <div className="text-xl font-bold text-green-600">
                {analytics.mrrFormatted}
              </div>
              <p className="text-xs text-muted-foreground">
                Doanh thu tháng này
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Subscribers</CardTitle>
              <Users className="h-4 w-4 text-blue-500" />
            </CardHeader>
            <CardContent>
              <div className="text-xl font-bold">{analytics.totalActive}</div>
              <p className="text-xs text-muted-foreground">
                {analytics.activeSubscriptions} sub · {analytics.activeInApps}{" "}
                one-time
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">
                Mới tháng này
              </CardTitle>
              <Gift className="h-4 w-4 text-purple-500" />
            </CardHeader>
            <CardContent>
              <div className="text-xl font-bold text-purple-600">
                {analytics.newSubsThisMonth}
              </div>
              <p className="text-xs text-muted-foreground">Đăng ký mới</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Churn</CardTitle>
              <TrendingDown className="h-4 w-4 text-red-500" />
            </CardHeader>
            <CardContent>
              <div className="text-xl font-bold text-red-600">
                {analytics.churnRate}%
              </div>
              <p className="text-xs text-muted-foreground">
                {analytics.churnedThisMonth} đã hủy/tháng này
              </p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium">Refund rate</CardTitle>
              <XCircle className="h-4 w-4 text-orange-500" />
            </CardHeader>
            <CardContent>
              <div className="text-xl font-bold text-orange-600">
                {analytics.refundRate}%
              </div>
              <p className="text-xs text-muted-foreground">Tỷ lệ hoàn tiền</p>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {/* Revenue by month chart (simple bar chart) */}
      {analytics && analytics.revenueByMonth.length > 0 && (
        <Card className="mt-4">
          <CardHeader>
            <CardTitle>Doanh thu 12 tháng gần nhất</CardTitle>
          </CardHeader>
          <CardContent>
            <RevenueChart
              data={analytics.revenueByMonth}
              formatVND={formatVND}
            />
          </CardContent>
        </Card>
      )}

      {/* Filters + Search */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 mt-6">
        <div className="flex gap-2 flex-wrap">
          {filterTabs.map((tab) => (
            <Button
              key={tab.value}
              size="sm"
              variant={filter === tab.value ? "default" : "outline"}
              onClick={() => setFilter(tab.value)}
            >
              {tab.label}
            </Button>
          ))}
        </div>
        <div className="flex gap-2 ml-auto flex-wrap items-center">
          <Input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="w-40"
            title="Từ ngày"
          />
          <Input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="w-40"
            title="Đến ngày"
          />
          <Input
            placeholder="Tìm theo email, Order ID..."
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            onKeyDown={handleKeyDown}
            className="w-64"
          />
          <Button size="sm" variant="outline" onClick={handleSearch}>
            <Search className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Table */}
      <Card className="mt-4">
        <CardContent className="p-0">
          {error ? (
            <div className="p-8 text-center text-red-500">{error}</div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Order ID</TableHead>
                  <TableHead>Người dùng</TableHead>
                  <TableHead>Sản phẩm</TableHead>
                  <TableHead>Số tiền</TableHead>
                  <TableHead>Trạng thái</TableHead>
                  <TableHead>Auto-renew</TableHead>
                  <TableHead>Ngày mua</TableHead>
                  <TableHead>Hết hạn</TableHead>
                  <TableHead className="text-right">Hành động</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isPaymentsLoading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      {Array.from({ length: 9 }).map((_, j) => (
                        <TableCell key={j}>
                          <Skeleton className="h-5 w-full" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : payments.length === 0 ? (
                  <TableRow>
                    <TableCell
                      colSpan={9}
                      className="text-center text-muted-foreground py-10"
                    >
                      Không có giao dịch nào.
                    </TableCell>
                  </TableRow>
                ) : (
                  payments.map((payment) => (
                    <TableRow key={payment.id}>
                      <TableCell
                        className="font-mono text-xs max-w-30 truncate"
                        title={payment.orderId}
                      >
                        {payment.orderId?.slice(0, 20)}…
                      </TableCell>
                      <TableCell>
                        <div className="text-sm">
                          {payment.userEmail || payment.userId || "—"}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {payment.productId}
                      </TableCell>
                      <TableCell className="text-sm font-medium">
                        {formatVND(payment.amount)}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={STATUS_VARIANTS[payment.status] || "outline"}
                        >
                          {STATUS_LABELS[payment.status] || payment.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-center text-sm">
                        {payment.purchaseType === "subscription"
                          ? payment.autoRenewing
                            ? "✅"
                            : "❌"
                          : "—"}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(payment.purchaseTime)}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDate(payment.expiryTime)}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex gap-1 justify-end">
                          {payment.status === "pending" && (
                            <Button
                              size="sm"
                              variant="default"
                              disabled={actionLoading === payment.id}
                              onClick={() =>
                                handleStatusChange(payment.id, "active")
                              }
                              title="Xác nhận"
                            >
                              {actionLoading === payment.id ? (
                                <RefreshCw className="h-3 w-3 animate-spin" />
                              ) : (
                                <CheckCircle className="h-3 w-3" />
                              )}
                            </Button>
                          )}
                          {(payment.status === "active" ||
                            payment.status === "pending") && (
                            <Button
                              size="sm"
                              variant="destructive"
                              disabled={actionLoading === payment.id}
                              onClick={() =>
                                handleStatusChange(payment.id, "refunded")
                              }
                              title="Hoàn tiền"
                            >
                              {actionLoading === payment.id ? (
                                <RefreshCw className="h-3 w-3 animate-spin" />
                              ) : (
                                <XCircle className="h-3 w-3" />
                              )}
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Sync Modal */}
      {showSyncModal && (
        <div
          className="fixed inset-0 bg-black/50 flex items-center justify-center z-50"
          onClick={() => setShowSyncModal(false)}
        >
          <div
            className="bg-white dark:bg-gray-900 rounded-xl shadow-2xl p-6 w-full max-w-md mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-lg font-bold mb-4">
              Sync Purchase Token thủ công
            </h3>
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="syncToken"
                  className="text-sm font-medium block mb-1"
                >
                  Purchase Token <span className="text-red-500">*</span>
                </label>
                <Input
                  id="syncToken"
                  value={syncToken}
                  onChange={(e) => setSyncToken(e.target.value)}
                  placeholder="token từ Google Play..."
                />
              </div>
              <div>
                <label
                  htmlFor="syncProductId"
                  className="text-sm font-medium block mb-1"
                >
                  Product ID <span className="text-red-500">*</span>
                </label>
                <Input
                  id="syncProductId"
                  value={syncProductId}
                  onChange={(e) => setSyncProductId(e.target.value)}
                  placeholder="vd: hvac_premium_monthly"
                />
              </div>
              <div>
                <span className="text-sm font-medium block mb-1">Loại</span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant={
                      syncType === "subscription" ? "default" : "outline"
                    }
                    onClick={() => setSyncType("subscription")}
                  >
                    Subscription
                  </Button>
                  <Button
                    size="sm"
                    variant={syncType === "inapp" ? "default" : "outline"}
                    onClick={() => setSyncType("inapp")}
                  >
                    One-time
                  </Button>
                </div>
              </div>
              <div>
                <label
                  htmlFor="syncUserId"
                  className="text-sm font-medium block mb-1"
                >
                  Firebase UID (tùy chọn)
                </label>
                <Input
                  id="syncUserId"
                  value={syncUserId}
                  onChange={(e) => setSyncUserId(e.target.value)}
                  placeholder="uid người dùng..."
                />
              </div>
              <div>
                <label
                  htmlFor="syncUserEmail"
                  className="text-sm font-medium block mb-1"
                >
                  Email (tùy chọn)
                </label>
                <Input
                  id="syncUserEmail"
                  value={syncUserEmail}
                  onChange={(e) => setSyncUserEmail(e.target.value)}
                  placeholder="email@example.com"
                />
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <Button
                variant="outline"
                className="flex-1"
                onClick={() => setShowSyncModal(false)}
              >
                Hủy
              </Button>
              <Button
                className="flex-1"
                disabled={isSyncing}
                onClick={handleSync}
              >
                {isSyncing ? (
                  <>
                    <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                    Đang sync...
                  </>
                ) : (
                  "Xác nhận Sync"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// ─── Revenue Chart ────────────────────────────────────────────────────────────

function RevenueChart({
  data,
  formatVND,
}: {
  data: { month: string; revenue: number }[];
  formatVND: (n: number) => string;
}) {
  const maxRevenue = Math.max(...data.map((d) => d.revenue), 1);

  return (
    <div className="flex items-end gap-1 h-32">
      {data.map((d) => {
        const heightPct = maxRevenue > 0 ? (d.revenue / maxRevenue) * 100 : 0;
        const [year, month] = d.month.split("-");
        const label = `${month}/${year.slice(2)}`;
        return (
          <div
            key={d.month}
            className="flex-1 flex flex-col items-center gap-1"
          >
            <span className="text-xs text-muted-foreground">
              {d.revenue > 0 ? formatVND(d.revenue) : "—"}
            </span>
            <div
              className="w-full bg-blue-400 rounded-sm hover:bg-blue-500 transition-colors cursor-default"
              style={{ height: `${Math.max(heightPct, 2)}%` }}
              title={`${label}: ${formatVND(d.revenue)}`}
            />
            <span className="text-xs text-muted-foreground">{label}</span>
          </div>
        );
      })}
    </div>
  );
}
