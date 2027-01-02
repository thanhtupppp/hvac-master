import { NextResponse } from "next/server";
import { requireAdmin, adminDb } from "@/lib/firebase-admin";

function toDate(val: unknown): Date | null {
  if (!val) return null;
  if (val instanceof Date) return val;
  if (typeof val === "string") {
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (
    typeof val === "object" &&
    "toDate" in val &&
    typeof (val as { toDate: () => Date }).toDate === "function"
  ) {
    return (val as { toDate: () => Date }).toDate();
  }
  const rec = val as { _seconds?: number; seconds?: number };
  const secs = rec._seconds ?? rec.seconds;
  if (typeof secs === "number") return new Date(secs * 1000);
  return null;
}

/**
 * GET /api/payments/analytics
 * Single-scan in-memory aggregation (zero composite index requirements).
 */
export async function GET(req: Request) {
  try {
    await requireAdmin(req);
  } catch (authError: unknown) {
    const err = authError as { message?: string; status?: number };
    return NextResponse.json(
      { error: err.message || "Unauthorized" },
      { status: err.status || 401 },
    );
  }

  try {
    const now = new Date();
    const twelveMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 11, 1);
    const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);

    const [paymentsSnap, vipCountSnap, totalUsersSnap] = await Promise.all([
      adminDb.collection("payments").get(),
      adminDb.collection("users").where("isPremium", "==", true).count().get(),
      adminDb.collection("users").count().get(),
    ]);

    const vipCount = vipCountSnap.data().count;
    const totalUsers = totalUsersSnap.data().count;

    const monthlyRevenue: Record<string, number> = {};
    for (let i = 0; i < 12; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      monthlyRevenue[key] = 0;
    }

    let mrr = 0;
    let totalActive = 0;
    let activeSubscriptions = 0;
    let activeInApps = 0;
    let expiredThisMonth = 0;
    let cancelledThisMonth = 0;
    let newSubsThisMonth = 0;
    let newSubsLastMonth = 0;
    let refundedCount = 0;
    let recentPaymentsCount = 0;
    const productRevenue: Record<string, { revenue: number; count: number }> =
      {};

    for (const doc of paymentsSnap.docs) {
      const d = doc.data();
      const status = String(d.status || "");
      const purchaseType = String(d.purchaseType || "subscription");
      const amount = Number(d.amount) || 0;
      const purchaseTime = toDate(d.purchaseTime);
      const expiryTime = toDate(d.expiryTime);
      const updatedAt = toDate(d.updatedAt);

      if (status === "active") {
        const notExpired = !expiryTime || expiryTime > now;
        if (purchaseType === "inapp") {
          activeInApps++;
        } else {
          activeSubscriptions++;
          if (notExpired) {
            totalActive++;
            mrr += amount;
          }
        }
      }

      if (status === "refunded") {
        refundedCount++;
      }

      if (status === "expired" && expiryTime && expiryTime >= startOfThisMonth) {
        expiredThisMonth++;
      }
      if (status === "cancelled" && updatedAt && updatedAt >= startOfThisMonth) {
        cancelledThisMonth++;
      }

      if (purchaseTime) {
        if (purchaseTime >= startOfThisMonth) {
          newSubsThisMonth++;
        } else if (
          purchaseTime >= startOfLastMonth &&
          purchaseTime < startOfThisMonth
        ) {
          newSubsLastMonth++;
        }

        if (purchaseTime >= twelveMonthsAgo) {
          recentPaymentsCount++;
          const key = `${purchaseTime.getFullYear()}-${String(purchaseTime.getMonth() + 1).padStart(2, "0")}`;
          if (status === "active" || status === "expired") {
            if (key in monthlyRevenue) {
              monthlyRevenue[key] += amount;
            }
            const pid = String(d.productId || "VIP");
            if (!productRevenue[pid]) {
              productRevenue[pid] = { revenue: 0, count: 0 };
            }
            productRevenue[pid].revenue += amount;
            productRevenue[pid].count += 1;
          }
        }
      }
    }

    const revenueByMonth = Object.entries(monthlyRevenue)
      .map(([month, revenue]) => ({ month, revenue }))
      .sort((a, b) => a.month.localeCompare(b.month));

    const topProducts = Object.entries(productRevenue)
      .map(([productId, data]) => ({ productId, ...data }))
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);

    const churnedThisMonth = expiredThisMonth + cancelledThisMonth;
    const activeAtStartOfMonth = Math.max(1, totalActive - newSubsThisMonth);
    const churnRate =
      Math.round((churnedThisMonth / activeAtStartOfMonth) * 1000) / 10;
    const refundRate =
      recentPaymentsCount > 0
        ? Math.round((refundedCount / recentPaymentsCount) * 1000) / 10
        : 0;

    return NextResponse.json({
      mrr,
      mrrFormatted: formatVND(mrr),
      activeSubscriptions,
      activeInApps,
      totalActive,
      vipCount,
      totalUsers,
      vipRate:
        totalUsers > 0 ? Math.round((vipCount / totalUsers) * 1000) / 10 : 0,
      newSubsThisMonth,
      newSubsLastMonth,
      churnedThisMonth,
      churnRate,
      refundRate,
      revenueByMonth,
      topProducts,
      generatedAt: now.toISOString(),
    });
  } catch (error) {
    console.error("Error generating analytics:", error);
    return NextResponse.json(
      { error: "Failed to generate analytics." },
      { status: 500 },
    );
  }
}

const vndFormatter = new Intl.NumberFormat("vi-VN", {
  style: "currency",
  currency: "VND",
  maximumFractionDigits: 0,
});

function formatVND(amount: number): string {
  return vndFormatter.format(amount);
}
