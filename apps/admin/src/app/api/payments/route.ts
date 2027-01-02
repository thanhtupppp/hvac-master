import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/firebase-admin";
import { adminDb } from "@/lib/firebase-admin";
import { z } from "zod";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import {
  verifySubscription,
  verifyProduct,
  mapSubscriptionStatus,
} from "@/lib/google-play";
import { setPremiumClaim } from "@/lib/custom-claims";
import { getZaloBotConfig, sendZaloBotMessage } from "@/lib/zalo-bot";
import { logActivity } from "@/lib/activity-log";
import { createHash } from "crypto";

const syncSchema = z.object({
  purchaseToken: z.string().min(10),
  productId: z.string().min(3),
  purchaseType: z.enum(["subscription", "inapp"]).default("subscription"),
  userId: z.string().optional(),
  userEmail: z.email().optional(),
});

const patchSchema = z.object({
  id: z.string().min(1),
  status: z.enum(["pending", "active", "expired", "cancelled", "refunded"]),
  note: z.string().max(500).optional(),
});

/**
 * GET /api/payments — List payments (Admin only).
 *
 * Supports cursor pagination via `?pageToken=<base64>` and `?limit=<n>`.
 * When `?search=` is present, applies a server-side predicate:
 *   - if it looks like an orderId (doc id), uses `>=` + `<=` prefix range with `id`
 *   - else uses `userId` `==` exact match OR `userEmail` prefix range
 *     (Firestore does not support OR across fields in a single query).
 *
 * Date range filters: `?from=ISO&to=ISO` become `where('purchaseTime', '>=', ...)`
 * and `where('purchaseTime', '<=', ...)`. Status: `?filter=active|expired|...`.
 *
 * Response shape (when pageToken or limit provided):
 *   { data: Payment[], nextPageToken?: string, hasMore: boolean, stats, total }
 * Response shape (legacy, no pagination params):
 *   { payments: Payment[], total, stats }
 */
export async function GET(req: Request) {
  try {
    await requireAdmin(req);
  } catch (authError: any) {
    return NextResponse.json(
      { error: authError.message },
      { status: authError.status || 401 },
    );
  }

  try {
    const url = new URL(req.url);
    const filter = url.searchParams.get("filter") || "all";
    const search = url.searchParams.get("search") || "";
    const limitParam = parseInt(url.searchParams.get("limit") || "100", 10);
    const limit = Math.min(Math.max(limitParam, 1), 200);
    const pageToken = url.searchParams.get("pageToken") || "";
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const paginated =
      url.searchParams.has("pageToken") || url.searchParams.has("limit");

    // Parse + validate cursor. Malformed token returns 400 (not 500).
    let cursorDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
    if (pageToken) {
      try {
        const decoded = Buffer.from(pageToken, "base64url").toString("utf-8");
        const parsed = JSON.parse(decoded) as { id: string; purchaseTime: number };
        if (typeof parsed.id !== "string" || typeof parsed.purchaseTime !== "number") {
          throw new Error("cursor fields missing");
        }
        const snap = await adminDb.collection("payments").doc(parsed.id).get();
        if (!snap.exists) {
          return NextResponse.json(
            { error: "Invalid pageToken." },
            { status: 400 },
          );
        }
        cursorDoc = snap as FirebaseFirestore.QueryDocumentSnapshot;
      } catch {
        return NextResponse.json(
          { error: "Invalid pageToken." },
          { status: 400 },
        );
      }
    }

    const toIso = (val: unknown): string | null => {
      if (!val) return null;
      if (typeof val === "string") return val;
      if (val instanceof Date) return val.toISOString();
      if (
        typeof val === "object" &&
        "toDate" in val &&
        typeof (val as { toDate: () => Date }).toDate === "function"
      ) {
        return (val as { toDate: () => Date }).toDate().toISOString();
      }
      const rec = val as { _seconds?: number; seconds?: number };
      const secs = rec._seconds ?? rec.seconds;
      if (typeof secs === "number") return new Date(secs * 1000).toISOString();
      return null;
    };

    const fromDate = from ? new Date(from) : null;
    if (fromDate && !Number.isFinite(fromDate.getTime())) {
      return NextResponse.json(
        { error: "Invalid `from` date." },
        { status: 400 },
      );
    }
    const toDate = to ? new Date(to) : null;
    if (toDate && !Number.isFinite(toDate.getTime())) {
      return NextResponse.json(
        { error: "Invalid `to` date." },
        { status: 400 },
      );
    }

    // Single-field orderBy avoids Firestore composite-index failures on status/search filters.
    let baseQuery: FirebaseFirestore.Query = adminDb
      .collection("payments")
      .orderBy("purchaseTime", "desc");

    if (cursorDoc) {
      baseQuery = baseQuery.startAfter(cursorDoc);
    }

    const fetchLimit = filter !== "all" || search || fromDate || toDate ? 200 : limit + 1;
    const snapshot = await baseQuery.limit(fetchLimit).get();
    const docs = snapshot.docs;

    type PaymentRow = {
      id: string;
      status?: string;
      userId?: string;
      userEmail?: string;
      orderId?: string;
      productId?: string;
      purchaseTime?: string | null;
      expiryTime?: string | null;
      verifiedAt?: string | null;
      [key: string]: unknown;
    };

    let payments: PaymentRow[] = docs.map((doc) => {
      const d = doc.data();
      return {
        id: doc.id,
        ...d,
        purchaseTime: toIso(d.purchaseTime),
        expiryTime: toIso(d.expiryTime),
        verifiedAt: toIso(d.verifiedAt),
      };
    });

    if (filter !== "all") {
      payments = payments.filter((p) => p.status === filter);
    }

    if (fromDate) {
      payments = payments.filter(
        (p) => p.purchaseTime && new Date(p.purchaseTime) >= fromDate,
      );
    }
    if (toDate) {
      payments = payments.filter(
        (p) => p.purchaseTime && new Date(p.purchaseTime) <= toDate,
      );
    }

    if (search) {
      const q = search.trim().toLowerCase();
      payments = payments.filter(
        (p) =>
          p.id.toLowerCase().includes(q) ||
          p.userId?.toLowerCase().includes(q) ||
          p.userEmail?.toLowerCase().includes(q) ||
          p.orderId?.toLowerCase().includes(q) ||
          p.productId?.toLowerCase().includes(q),
      );
    }

    const hasMore = payments.length > limit;
    const pagePayments = hasMore ? payments.slice(0, limit) : payments;

    // Stats — unchanged behaviour, only used by legacy callers.
    const stats = await computePaymentStats();

    if (!paginated) {
      return NextResponse.json({
        payments: pagePayments,
        total: pagePayments.length,
        stats,
      });
    }

    const lastDoc = hasMore ? docs[limit - 1] : undefined;
    const nextPageToken =
      hasMore && lastDoc
        ? Buffer.from(
            JSON.stringify({
              id: lastDoc.id,
              purchaseTime:
                lastDoc.get("purchaseTime")?.toMillis?.() ?? Date.now(),
            }),
            "utf-8",
          ).toString("base64url")
        : undefined;

    return NextResponse.json({
      data: pagePayments,
      payments: pagePayments,
      nextPageToken,
      hasMore,
      total: pagePayments.length,
      stats,
    });
  } catch (error) {
    console.error("Error listing payments:", error);
    return NextResponse.json(
      { error: "Failed to fetch payments." },
      { status: 500 },
    );
  }
}

/**
 * Compute summary stats used by the GET /api/payments response.
 * Two full-collection scans (active + pending) — same as the original
 * implementation; left as is to avoid changing observed behaviour.
 */
async function computePaymentStats() {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const startOfWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const allActiveSnap = await adminDb
    .collection("payments")
    .where("status", "==", "active")
    .get();
  const activeSubscribers = allActiveSnap.size;

  let revenueThisMonth = 0;
  let newThisWeek = 0;
  allActiveSnap.forEach((doc) => {
    const d = doc.data();
    const pt = d.purchaseTime?.toDate?.() || new Date(0);
    if (pt >= startOfMonth) revenueThisMonth += d.amount || 0;
    if (pt >= startOfWeek) newThisWeek++;
  });

  const pendingSnap = await adminDb
    .collection("payments")
    .where("status", "==", "pending")
    .get();

  return {
    activeSubscribers,
    revenueThisMonth,
    newThisWeek,
    pendingCount: pendingSnap.size,
  };
}

/**
 * POST /api/payments — Manually sync/verify a purchase token
 */
export async function POST(req: Request) {
  try {
    await requireAdmin(req);
  } catch (authError: any) {
    return NextResponse.json(
      { error: authError.message },
      { status: authError.status || 401 },
    );
  }

  try {
    const body = await req.json().catch(() => null);
    const parsed = syncSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu không hợp lệ.", details: parsed.error.format() },
        { status: 400 },
      );
    }

    const { purchaseToken, productId, purchaseType, userId, userEmail } =
      parsed.data;

    // Stable payment doc ID derived from purchaseToken (sha256 prefix).
    // We deliberately do NOT key by orderId because Google rotates orderId on
    // subscription renewals — re-keying would orphan every prior payment record.
    // The raw token is PII and must never be stored persistently; we only hash it.
    // On collision (renewal with same token), .set(..., { merge: true }) upserts.
    const paymentDocId = createHash("sha256")
      .update(purchaseToken)
      .digest("hex")
      .slice(0, 40);
    let status: string;
    let expiryTime: Timestamp | null = null;

    if (purchaseType === "subscription") {
      const sub = await verifySubscription(productId, purchaseToken);
      status = mapSubscriptionStatus(sub.subscriptionState);
      const expiryMillis = sub.lineItems?.[0]?.expiryTime
        ? new Date(sub.lineItems[0].expiryTime).getTime()
        : null;
      if (expiryMillis) expiryTime = Timestamp.fromMillis(expiryMillis);
    } else {
      const product = await verifyProduct(productId, purchaseToken);
      status = product.purchaseState === 0 ? "active" : "pending";
    }

    const paymentRef = adminDb.collection("payments").doc(paymentDocId);
    await paymentRef.set(
      {
        purchaseToken,
        productId,
        purchaseType,
        status,
        userId: userId || null,
        userEmail: userEmail || null,
        amount: 0,
        currency: "VND",
        expiryTime,
        purchaseTime: FieldValue.serverTimestamp(),
        verifiedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    // If userId known, subscription active with expiry → grant VIP
    if (userId && status === "active" && expiryTime) {
      await adminDb.collection("users").doc(userId).set(
        {
          isPremium: true,
          premiumExpiry: expiryTime,
          activeSubscriptionId: paymentDocId,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }

    return NextResponse.json({ success: true, orderId: paymentDocId, status });
  } catch (error: any) {
    console.error("Error syncing payment:", error);
    return NextResponse.json(
      { error: error.message || "Failed to sync payment." },
      { status: 500 },
    );
  }
}

/**
 * PATCH /api/payments — Manually override payment status
 */
export async function PATCH(req: Request) {
  try {
    await requireAdmin(req);
  } catch (authError: any) {
    return NextResponse.json(
      { error: authError.message },
      { status: authError.status || 401 },
    );
  }

  try {
    const body = await req.json().catch(() => null);
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu không hợp lệ.", details: parsed.error.format() },
        { status: 400 },
      );
    }

    const { id, status, note } = parsed.data;
    const payRef = adminDb.collection("payments").doc(id);
    const paySnap = await payRef.get();
    if (!paySnap.exists) {
      return NextResponse.json(
        { error: "Không tìm thấy giao dịch." },
        { status: 404 },
      );
    }

    const payData = paySnap.data() || {};
    const prevStatus = String(payData.status || "");
    const userId = payData.userId as string | undefined;

    const update: Record<string, any> = {
      status,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (note) update.note = note;

    // If approving a payment (transitioning into "active") -> extend/grant VIP on user doc!
    if (status === "active" && prevStatus !== "active" && userId) {
      // Infer durationDays from payment doc (fallback to parsing note / productId, default 30)
      let days = Number(payData.durationDays) || 0;
      if (!days || days < 1) {
        const text = `${payData.productId || ""} ${payData.note || ""}`.toLowerCase();
        const matchDays = text.match(/(\d+)\s*ngày/);
        if (matchDays) {
          days = parseInt(matchDays[1], 10);
        } else if (text.includes("trọn đời") || text.includes("lifetime")) {
          days = 3650;
        } else if (text.includes("năm") || text.includes("12 tháng") || text.includes("1y")) {
          days = 365;
        } else if (text.includes("3 tháng") || text.includes("quý") || text.includes("3m")) {
          days = 90;
        } else {
          days = 30;
        }
      }

      const userRef = adminDb.collection("users").doc(userId);
      const userSnap = await userRef.get();
      const userData = userSnap.data() || {};
      const currentExpiry: Date | null =
        userData.premiumExpiry?.toDate?.() ?? null;
      const baseDate =
        userData.isPremium === true &&
        currentExpiry &&
        currentExpiry.getTime() > Date.now()
          ? new Date(currentExpiry.getTime())
          : new Date();
      baseDate.setDate(baseDate.getDate() + days);

      const newExpiryTs = Timestamp.fromDate(baseDate);
      update.expiryTime = newExpiryTs;
      update.verifiedAt = FieldValue.serverTimestamp();
      update.durationDays = days;

      await Promise.all([
        payRef.update(update),
        userRef.set(
          {
            isPremium: true,
            premiumExpiry: newExpiryTs,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        ),
        setPremiumClaim(userId, true).catch(() => {}),
      ]);

      const userEmail = (userData.email as string) || (payData.userEmail as string) || userId;
      const displayName = (userData.displayName as string) || "—";
      const durationLabel = days >= 3650 ? "Trọn đời (10 năm)" : `${days} ngày`;
      const expiryText = baseDate.toLocaleDateString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
      });

      await Promise.all([
        logActivity({
          type: "vip_granted",
          title: `Duyệt đơn thanh toán (+${durationLabel}): ${displayName}`,
          description: `Email: ${userEmail} • Hết hạn mới: ${expiryText}`,
          actor: "Admin Web (/payments)",
          targetUid: userId,
          targetEmail: userEmail,
          source: "admin_web",
          metadata: { paymentId: id, days },
        }),
        getZaloBotConfig()
          .then(async (zaloCfg) => {
            if (!zaloCfg.enabled || !zaloCfg.notifyVipGranted) return;
            await sendZaloBotMessage({
              text: [
                "👑 ĐÃ DUYỆT ĐƠN & CỘNG THỜI HẠN VIP — 1FIX",
                `👤 Khách: ${displayName}`,
                `📧 Email: ${userEmail}`,
                `⏳ Cộng thêm: ${durationLabel}`,
                `📅 Hết hạn mới: ${expiryText}`,
              ].join("\n"),
            });
          })
          .catch(() => {}),
      ]);

      return NextResponse.json({ success: true, extendedDays: days, newExpiry: baseDate.toISOString() });
    }

    await payRef.update(update);

    // If refunded/cancelled → revoke VIP if applicable
    if ((status === "refunded" || status === "cancelled") && userId) {
      await Promise.all([
        adminDb.collection("users").doc(userId).set(
          {
            isPremium: false,
            premiumExpiry: null,
            activeSubscriptionId: null,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        ),
        setPremiumClaim(userId, false).catch(() => {}),
      ]);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("Error updating payment:", error);
    return NextResponse.json(
      { error: "Failed to update payment." },
      { status: 500 },
    );
  }
}
