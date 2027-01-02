import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";

export type ActivityType =
  | "new_user"
  | "vip_request"
  | "vip_granted"
  | "vip_revoked"
  | "user_status"
  | "account_locked"
  | "device_reset"
  | "cdn_sync";

export interface LogActivityParams {
  type: ActivityType;
  title: string;
  description?: string;
  actor?: string; // Admin email, "zalo_bot", or user email
  targetUid?: string;
  targetEmail?: string;
  source?: "app_android" | "app_web" | "admin_web" | "zalo_bot" | "system";
  metadata?: Record<string, unknown>;
}

/**
 * Best-effort write to Firestore `activity_logs` collection.
 */
export async function logActivity(params: LogActivityParams): Promise<void> {
  try {
    await adminDb.collection("activity_logs").add({
      type: params.type,
      title: params.title,
      description: params.description || "",
      actor: params.actor || "system",
      targetUid: params.targetUid || null,
      targetEmail: params.targetEmail || null,
      source: params.source || "system",
      metadata: params.metadata || {},
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    console.warn("[ActivityLog] Write failed:", err);
  }
}

/**
 * Records a VietQR / manual / Zalo Bot VIP transaction into `payments` collection
 * so it appears on the `/payments` dashboard.
 */
export async function recordManualPayment(params: {
  userId: string;
  userEmail: string;
  orderId: string;
  productId: string;
  status: "pending" | "active" | "cancelled";
  amount: number;
  durationDays?: number;
  expiryDate?: Date | null;
  source: "vietqr_request" | "admin_web" | "zalo_bot";
  note?: string;
}): Promise<void> {
  try {
    // When approving VIP, upgrade the user's latest pending VietQR payment if present
    // so revenue/amount from the customer's transfer request is preserved.
    if (params.status === "active") {
      const pendingSnap = await adminDb
        .collection("payments")
        .where("userId", "==", params.userId)
        .get();

      const pendingDocs = pendingSnap.docs
        .filter((d) => d.data()?.status === "pending")
        .sort((a, b) => {
          const ta = a.data()?.purchaseTime?.toMillis?.() ?? 0;
          const tb = b.data()?.purchaseTime?.toMillis?.() ?? 0;
          return tb - ta;
        });

      if (pendingDocs.length > 0) {
        const latestPending = pendingDocs[0];
        const existingAmount = Number(latestPending.data()?.amount) || 0;
        await latestPending.ref.set(
          {
            status: "active",
            amount: params.amount > 0 ? params.amount : existingAmount,
            durationDays:
              params.durationDays ??
              Number(latestPending.data()?.durationDays) ??
              30,
            expiryTime: params.expiryDate
              ? Timestamp.fromDate(params.expiryDate)
              : null,
            verifiedAt: FieldValue.serverTimestamp(),
            approvedSource: params.source,
            note: params.note || latestPending.data()?.note || "",
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        return;
      }
    }

    await adminDb.collection("payments").add({
      userId: params.userId,
      userEmail: params.userEmail,
      orderId: params.orderId,
      purchaseToken: `${params.source}_${Date.now()}`,
      productId: params.productId,
      purchaseType: "subscription",
      status: params.status,
      amount: params.amount,
      durationDays: params.durationDays ?? 30,
      currency: "VND",
      autoRenewing: false,
      source: params.source,
      note: params.note || "",
      purchaseTime: FieldValue.serverTimestamp(),
      expiryTime: params.expiryDate
        ? Timestamp.fromDate(params.expiryDate)
        : null,
      verifiedAt:
        params.status === "active" ? FieldValue.serverTimestamp() : null,
      updatedAt: FieldValue.serverTimestamp(),
    });
  } catch (err) {
    console.warn("[ManualPayment] Write failed:", err);
  }
}
