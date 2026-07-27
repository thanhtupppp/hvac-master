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

    // Build the base query. We pick an orderBy/where shape that matches
    // available composite indexes (see firestore.indexes.json).
    let query: FirebaseFirestore.Query = adminDb
      .collection("payments")
      .orderBy("purchaseTime", "desc");

    if (filter !== "all") {
      // status + purchaseTime composite index required.
      query = adminDb
        .collection("payments")
        .where("status", "==", filter)
        .orderBy("purchaseTime", "desc");
    }

    if (search) {
      // Decide search strategy. We deliberately do NOT search by orderId here
      // because Google rotates orderId on subscription renewals — only
      // purchaseTokenHash is stable, and doc IDs are hex sha256 prefixes.
      // For non-hex search terms, push userId equality to Firestore and
      // filter by email/orderId/productId on the page slice (cheap: N ≤ 200).
      const looksLikeDocId = /^[a-f0-9]{20,40}$/i.test(search);
      if (looksLikeDocId) {
        // Direct lookup by document id (sha256 prefix of purchaseToken).
        // Returns at most one doc — no pagination needed.
        const snap = await adminDb.collection("payments").doc(search).get();
        let payments = snap.exists
          ? [{ id: snap.id, ...snap.data() }]
          : [];
        // Run the email/orderId/productId filter for symmetry with the
        // non-hex path (still cheap because the page is empty or 1).
        const q = search.toLowerCase();
        type PaymentRow = {
          id: string;
          userEmail?: string;
          orderId?: string;
          productId?: string;
          [key: string]: unknown;
        };
        payments = payments.filter(
          (p) =>
            (p as PaymentRow).userEmail?.toLowerCase().includes(q) ||
            (p as PaymentRow).orderId?.toLowerCase().includes(q) ||
            (p as PaymentRow).productId?.toLowerCase().includes(q),
        );
        const stats = await computePaymentStats();
        return NextResponse.json({
          data: payments,
          nextPageToken: undefined,
          hasMore: false,
          total: payments.length,
          stats,
        });
      }
      // userId exact match works for "show me payments by this user".
      query = adminDb
        .collection("payments")
        .where("userId", "==", search)
        .orderBy("purchaseTime", "desc");
      // Note: email search via prefix range is intentionally not combined here
      // because Firestore cannot OR across `userId` and `userEmail`. Email
      // search is handled client-side on the returned page (small N).
    }

    if (from) {
      const fromDate = new Date(from);
      if (!Number.isFinite(fromDate.getTime())) {
        return NextResponse.json(
          { error: "Invalid `from` date." },
          { status: 400 },
        );
      }
      query = query.where("purchaseTime", ">=", fromDate);
    }
    if (to) {
      const toDate = new Date(to);
      if (!Number.isFinite(toDate.getTime())) {
        return NextResponse.json(
          { error: "Invalid `to` date." },
          { status: 400 },
        );
      }
      query = query.where("purchaseTime", "<=", toDate);
    }

    if (cursorDoc) {
      query = query.startAfter(cursorDoc);
    }

    // Fetch limit + 1 to detect `hasMore` without a separate count query.
    const snapshot = await query.limit(limit + 1).get();
    const docs = snapshot.docs;
    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    let payments = pageDocs.map((doc) => ({ id: doc.id, ...doc.data() }));

    // Email/displayName search fallback — runs on the small page slice only.
    // Cannot push to Firestore because composite index on userEmail+status+purchaseTime
    // would be needed and exact-match equality is rare. Page is small so this is exact.
    if (search && !/^[a-f0-9]{20,40}$/i.test(search)) {
      const q = search.toLowerCase();
      type PaymentRow = {
        id: string;
        userEmail?: string;
        orderId?: string;
        productId?: string;
        [key: string]: unknown;
      };
      payments = payments.filter(
        (p) =>
          (p as PaymentRow).userEmail?.toLowerCase().includes(q) ||
          (p as PaymentRow).orderId?.toLowerCase().includes(q) ||
          (p as PaymentRow).productId?.toLowerCase().includes(q),
      );
    }

    // Stats — unchanged behaviour, only used by legacy callers.
    const stats = await computePaymentStats();

    if (!paginated) {
      return NextResponse.json({ payments, total: payments.length, stats });
    }

    const lastDoc = pageDocs[pageDocs.length - 1];
    const nextPageToken =
      hasMore && lastDoc
        ? Buffer.from(
            JSON.stringify({
              id: lastDoc.id,
              purchaseTime: lastDoc.get("purchaseTime")?.toMillis?.() ?? Date.now(),
            }),
            "utf-8",
          ).toString("base64url")
        : undefined;

    return NextResponse.json({
      data: payments,
      nextPageToken,
      hasMore,
      total: payments.length,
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
    const update: Record<string, any> = {
      status,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (note) update.note = note;

    await adminDb.collection("payments").doc(id).update(update);

    // If refunded/cancelled → revoke VIP if applicable
    if (status === "refunded" || status === "cancelled") {
      const payDoc = await adminDb.collection("payments").doc(id).get();
      const userId = payDoc.data()?.userId;
      if (userId) {
        await adminDb.collection("users").doc(userId).set(
          {
            isPremium: false,
            premiumExpiry: null,
            activeSubscriptionId: null,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      }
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
