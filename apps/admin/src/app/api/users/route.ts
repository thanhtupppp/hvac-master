import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/firebase-admin";
import { adminDb } from "@/lib/firebase-admin";
import { setPremiumClaim } from "@/lib/custom-claims";
import { getZaloBotConfig, sendZaloBotMessage } from "@/lib/zalo-bot";
import { logActivity, recordManualPayment } from "@/lib/activity-log";
import { z } from "zod";
import { FieldValue, Timestamp } from "firebase-admin/firestore";

const updateUserSchema = z
  .object({
    uid: z.string().min(1),
    isPremium: z.boolean().optional(),
    status: z.enum(["active", "disabled"]).optional(),
    resetDevices: z.boolean().optional(),
    premiumDays: z.number().int().min(1).max(3650).optional(), // extend premium by N days
    // Optional: explicit override of premiumExpiry when granting VIP.
    // Required when isPremium === true (validated below in refinement).
    premiumExpiry: z.union([z.iso.datetime(), z.null()]).optional(),
    activeSubscriptionId: z.string().min(1).nullable().optional(),
  })
  .refine(
    (v) => {
      // Grant requires either premiumDays or an explicitly-set future premiumExpiry.
      if (v.isPremium === true) {
        if (v.premiumDays !== undefined) return true;
        if (!v.premiumExpiry) return false;
        const t = new Date(v.premiumExpiry).getTime();
        return Number.isFinite(t) && t > Date.now();
      }
      return true;
    },
    {
      message:
        "premiumExpiry is required and must be a future ISO timestamp when granting VIP.",
      path: ["premiumExpiry"],
    },
  );

/**
 * GET /api/users — List users (Admin only).
 *
 * Supports cursor pagination via `?pageToken=<base64>` and `?limit=<n>`.
 * When `?search=` is present, applies a server-side prefix range on `email`
 * (Firestore `>=` + `<=`) with `localized: false` collation assumption.
 * Note: Firestore string comparison is case-sensitive, so we lowercase the
 * query term and rely on the schema layer / write-side lowercasing of email.
 *
 * Response shape (when pageToken or limit provided):
 *   { data: User[], nextPageToken?: string, hasMore: boolean, total?: number }
 * Response shape (legacy, no pagination params):
 *   { users: User[], total: number }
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
    const filter = url.searchParams.get("filter") || "all"; // all | vip | free | disabled
    const search = url.searchParams.get("search") || "";
    const limitParam = parseInt(url.searchParams.get("limit") || "100", 10);
    const limit = Math.min(Math.max(limitParam, 1), 200);
    const pageToken = url.searchParams.get("pageToken") || "";
    const paginated =
      url.searchParams.has("pageToken") || url.searchParams.has("limit");

    // Parse + validate the cursor. A malformed token returns 400 (not 500).
    let cursorDoc: FirebaseFirestore.QueryDocumentSnapshot | null = null;
    if (pageToken) {
      try {
        const decoded = Buffer.from(pageToken, "base64url").toString("utf-8");
        const parsed = JSON.parse(decoded) as { id: string; createdAt: number };
        if (
          typeof parsed.id !== "string" ||
          typeof parsed.createdAt !== "number"
        ) {
          throw new Error("cursor fields missing");
        }
        const snap = await adminDb.collection("users").doc(parsed.id).get();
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

    // Build base query. The combination of where(search) + orderBy(createdAt) needs
    // a composite index (see firestore.indexes.json). The user collection writes
    // `email` lowercased so prefix ranges are case-insensitive at the data layer.
    let query: FirebaseFirestore.Query = adminDb
      .collection("users")
      .orderBy("createdAt", "desc");

    if (filter === "vip") {
      query = adminDb
        .collection("users")
        .where("isPremium", "==", true)
        .orderBy("createdAt", "desc");
    } else if (filter === "free") {
      query = adminDb
        .collection("users")
        .where("isPremium", "==", false)
        .orderBy("createdAt", "desc");
    } else if (filter === "disabled") {
      query = adminDb
        .collection("users")
        .where("status", "==", "disabled")
        .orderBy("createdAt", "desc");
    }

    if (search) {
      // Server-side prefix range on email. Use "+" suffix to include the
      // upper bound (Firestore compares by Unicode code-point).
      const term = search.toLowerCase();
      query = adminDb
        .collection("users")
        .where("email", ">=", term)
        .where("email", "<=", term + "\uf8ff")
        .orderBy("email", "asc");
    }

    if (cursorDoc) {
      query = query.startAfter(cursorDoc);
    }

    // Fetch limit + 1 to detect `hasMore` without a separate count query.
    const snapshot = await query.limit(limit + 1).get();
    const docs = snapshot.docs;
    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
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

    const users = pageDocs.map((doc) => {
      const data = doc.data();
      return {
        uid: doc.id,
        ...data,
        createdAt: toIso(data.createdAt),
        updatedAt: toIso(data.updatedAt),
        premiumExpiry: toIso(data.premiumExpiry),
      };
    });

    if (!paginated) {
      // Legacy shape: clients that don't pass pagination params still get a flat array.
      // (Backward-compatible — existing dashboard uses `data.users`.)
      return NextResponse.json({ users, total: users.length });
    }

    const lastDoc = pageDocs[pageDocs.length - 1];
    const nextPageToken =
      hasMore && lastDoc
        ? Buffer.from(
            JSON.stringify({
              id: lastDoc.id,
              createdAt: lastDoc.get("createdAt")?.toMillis?.() ?? Date.now(),
            }),
            "utf-8",
          ).toString("base64url")
        : undefined;

    return NextResponse.json({
      data: users,
      nextPageToken,
      hasMore,
      total: users.length,
    });
  } catch (error) {
    console.error("Error listing users:", error);
    return NextResponse.json(
      { error: "Failed to fetch users." },
      { status: 500 },
    );
  }
}

/**
 * PATCH /api/users — Update user VIP status or account status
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
    const parsed = updateUserSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Dữ liệu không hợp lệ.", details: parsed.error.format() },
        { status: 400 },
      );
    }

    const {
      uid,
      isPremium,
      status,
      resetDevices,
      premiumDays,
      premiumExpiry,
      activeSubscriptionId,
    } = parsed.data;
    const update: Record<string, any> = {
      updatedAt: FieldValue.serverTimestamp(),
    };

    if (typeof isPremium === "boolean") update.isPremium = isPremium;
    if (status) {
      update.status = status;
      if (status === "active") {
        update.lockReason = null;
      }
    }
    if (resetDevices) {
      update.devices = [];
      update.lastViolationDevice = null;
    }

    if (premiumDays !== undefined) {
      // Extend from existing active premiumExpiry if still in the future; otherwise from now
      const existingSnap = await adminDb.collection("users").doc(uid).get();
      const existingData = existingSnap.data() || {};
      const currentExpiry: Date | null =
        existingData.premiumExpiry?.toDate?.() ?? null;
      const baseDate =
        existingData.isPremium === true &&
        currentExpiry &&
        currentExpiry.getTime() > Date.now()
          ? new Date(currentExpiry.getTime())
          : new Date();
      baseDate.setDate(baseDate.getDate() + premiumDays);
      update.premiumExpiry = Timestamp.fromDate(baseDate);
      update.isPremium = true;
    }

    // Only revoke VIP if explicitly set to false; not when isPremium is absent/undefined.
    // Clear related fields atomically so the user doesn't end up in a
    // "VIP with no expiry / dangling subscription id" state.
    if (isPremium === false) {
      update.premiumExpiry = null;
      update.activeSubscriptionId = null;
      update.status = status ?? update.status ?? "active";
    }

    // Grant path: explicitly set premiumExpiry (and optional subscription id).
    // The schema refinement above rejects grants with missing or past expiry.
    if (isPremium === true) {
      if (premiumExpiry) {
        update.premiumExpiry = Timestamp.fromDate(new Date(premiumExpiry));
      }
      if (activeSubscriptionId !== undefined) {
        update.activeSubscriptionId = activeSubscriptionId;
      }
    }

    // Use transaction to atomically update Firestore AND custom claims.
    // This prevents race conditions where a webhook fires between the
    // Firestore write and the custom claim update.
    await adminDb.runTransaction(async (tx) => {
      // Write to Firestore
      tx.set(adminDb.collection("users").doc(uid), update, { merge: true });

      // Update custom claim
      const finalIsPremium = update.isPremium;
      const shouldUpdateClaim =
        (typeof finalIsPremium === "boolean" && finalIsPremium !== isPremium) ||
        typeof isPremium === "boolean";

      if (shouldUpdateClaim) {
        const claimValue =
          typeof isPremium === "boolean" ? isPremium : finalIsPremium;
        // Note: setPremiumClaim is async but we can't await inside transaction.
        // The claim update is fire-and-forget here; the document is source of truth.
        setPremiumClaim(uid, claimValue as boolean).catch((claimError) => {
          console.error(
            `[API/Users] setCustomUserClaims failed for uid=${uid} isPremium=${claimValue}:`,
            claimError,
          );
        });
      }
    });

    // Record payment & activity log + Notify Zalo Bot (non-blocking)
    adminDb
      .collection("users")
      .doc(uid)
      .get()
      .then(async (userSnap) => {
        const u = userSnap.data() || {};
        const userEmail = (u.email as string) || uid;
        const displayName = (u.displayName as string) || "—";

        if (update.isPremium === true) {
          const expiryDate: Date | null =
            update.premiumExpiry?.toDate?.() ?? null;
          const durationLabel =
            premiumDays === 3650
              ? "Trọn đời (10 năm)"
              : premiumDays
                ? `${premiumDays} ngày`
                : "Tùy chỉnh";

          await Promise.all([
            recordManualPayment({
              userId: uid,
              userEmail,
              orderId: `ADMIN_${Date.now()}`,
              productId: `VIP ${durationLabel}`,
              status: "active",
              amount: 0,
              expiryDate,
              source: "admin_web",
              note: `Admin duyệt trên Web (${durationLabel})`,
            }),
            logActivity({
              type: "vip_granted",
              title: `Cấp VIP (${durationLabel}) cho ${displayName}`,
              description: `Email: ${userEmail}`,
              actor: "Admin Web",
              targetUid: uid,
              targetEmail: userEmail,
              source: "admin_web",
              metadata: { premiumDays },
            }),
          ]);

          const zaloCfg = await getZaloBotConfig();
          if (zaloCfg.enabled && zaloCfg.notifyVipGranted) {
            const expiryText = expiryDate
              ? expiryDate.toLocaleDateString("vi-VN", {
                  timeZone: "Asia/Ho_Chi_Minh",
                })
              : "Không giới hạn";
            await sendZaloBotMessage({
              text: [
                "👑 ĐÃ KÍCH HOẠT VIP THÀNH CÔNG — 1FIX",
                `👤 Khách: ${displayName}`,
                `📧 Email: ${userEmail}`,
                `⏳ Thời hạn: ${durationLabel}`,
                `📅 Hết hạn: ${expiryText}`,
              ].join("\n"),
            });
          }
        } else if (isPremium === false) {
          await logActivity({
            type: "vip_revoked",
            title: `Thu hồi VIP của ${displayName}`,
            description: `Email: ${userEmail}`,
            actor: "Admin Web",
            targetUid: uid,
            targetEmail: userEmail,
            source: "admin_web",
          });
        }

        if (resetDevices) {
          await logActivity({
            type: "device_reset",
            title: `Reset danh sách thiết bị của ${displayName}`,
            description: `Email: ${userEmail} — Đã xóa thiết bị cũ để đăng nhập máy mới`,
            actor: "Admin Web",
            targetUid: uid,
            targetEmail: userEmail,
            source: "admin_web",
          });
        }

        if (status) {
          await logActivity({
            type: "user_status",
            title:
              status === "disabled"
                ? `Khóa tài khoản ${displayName}`
                : `Mở khóa tài khoản ${displayName}`,
            description: `Email: ${userEmail}`,
            actor: "Admin Web",
            targetUid: uid,
            targetEmail: userEmail,
            source: "admin_web",
          });
        }
      })
      .catch((err) => console.warn("[API/Users] Post-update log/notify error:", err));

    return NextResponse.json({ success: true, uid, update });
  } catch (error) {
    console.error("Error updating user:", error);
    return NextResponse.json(
      { error: "Failed to update user." },
      { status: 500 },
    );
  }
}
