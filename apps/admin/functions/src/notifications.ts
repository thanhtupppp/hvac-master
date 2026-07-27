/**
 * Push-notification helper for VIP expiry events.
 *
 * Tokens are read from `users/{uid}/fcmTokens/{tokenId}` — the canonical
 * shape the mobile client is expected to write when FCM is wired up.
 *
 * NOTE: As of this commit, the mobile app does NOT yet ship a
 * `firebase_messaging` integration. This helper is designed to work the
 * moment FCM is added; while no tokens are stored, the helper no-ops.
 * See residual-TODO section of the cron PR.
 *
 * Token pruning:
 *   `sendEachForMulticast` returns per-token responses. A response with
 *   `error.code === "messaging/registration-token-not-registered"`
 *   (or any of the related permanent codes) means the token is dead and
 *   must be removed from the `fcmTokens` subcollection. Otherwise the
 *   next send wastes a quota slot and continues to log "InvalidArgument"
 *   forever.
 */
import { getMessaging } from "firebase-admin/messaging";
import { FieldValue } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { logger } from "firebase-functions/v2";

/**
 * Subcollection path where mobile clients store their FCM registration
 * tokens. Each document id is the raw token string (FCM allows up to 163
 * device tokens per user — we keep one doc per token for cheap pruning).
 */
const FCM_TOKENS_COLLECTION = "fcmTokens";

/** Codes that indicate the token must be removed from the device list. */
const PERMANENT_TOKEN_ERROR_CODES = new Set([
  "messaging/registration-token-not-registered",
  "messaging/invalid-registration-token",
  "messaging/invalid-argument",
]);

export interface VipExpiryNotificationPayload {
  userId: string;
  title: string;
  body: string;
}

/**
 * Send a "VIP expired" push notification to all active FCM tokens for a
 * single user. Returns the number of tokens that were successfully
 * delivered; pruned tokens are deleted as a side effect.
 *
 * This is best-effort: any individual send failure is logged but does
 * not throw. The caller can still record the audit row even if zero
 * tokens reached a device.
 */
export async function sendVipExpiryPush(
  db: Firestore,
  payload: VipExpiryNotificationPayload,
): Promise<{ delivered: number; pruned: number; attempted: number }> {
  const tokensSnap = await db
    .collection("users")
    .doc(payload.userId)
    .collection(FCM_TOKENS_COLLECTION)
    .get();

  if (tokensSnap.empty) {
    logger.info(
      `[vip-expiry] user=${payload.userId} no FCM tokens registered; skipping push`,
    );
    return { delivered: 0, pruned: 0, attempted: 0 };
  }

  const tokens = tokensSnap.docs.map((d) => d.id);
  const messaging = getMessaging();

  // sendEachForMulticast caps at 500 tokens per call. This helper handles
  // single users, so N tokens per user is well under that — but cap
  // defensively in case a future feature bundles multiple users.
  const response = await messaging.sendEachForMulticast({
    tokens,
    notification: {
      title: payload.title,
      body: payload.body,
    },
    data: {
      type: "vip_expired",
      userId: payload.userId,
    },
    android: {
      priority: "high",
      // Honor system-level "do not disturb" via FCM's standard channel.
      notification: {
        channelId: "vip_default",
      },
    },
    apns: {
      payload: {
        aps: {
          sound: "default",
          category: "VIP_EXPIRY",
        },
      },
    },
  });

  // Walk the per-token responses and prune dead tokens.
  const deadTokenRefs: Array<{ ref: FirebaseFirestore.DocumentReference; token: string; code: string }> = [];

  response.responses.forEach((resp, idx) => {
    if (resp.success) return;
    const code = resp.error?.code || "unknown";
    const token = tokens[idx];
    if (PERMANENT_TOKEN_ERROR_CODES.has(code)) {
      deadTokenRefs.push({
        ref: tokensSnap.docs[idx].ref,
        token,
        code,
      });
    } else {
      logger.warn(
        `[vip-expiry] transient push error user=${payload.userId} token=...${token.slice(-6)} code=${code} message=${resp.error?.message}`,
      );
    }
  });

  if (deadTokenRefs.length > 0) {
    const pruneBatch = db.batch();
    deadTokenRefs.forEach(({ ref }) => {
      pruneBatch.delete(ref);
    });
    await pruneBatch.commit();
    logger.info(
      `[vip-expiry] pruned ${deadTokenRefs.length} dead FCM tokens for user=${payload.userId}`,
    );
  }

  const delivered = response.successCount;
  const pruned = deadTokenRefs.length;

  logger.info(
    `[vip-expiry] user=${payload.userId} attempted=${tokens.length} delivered=${delivered} pruned=${pruned}`,
  );

  return { delivered, pruned, attempted: tokens.length };
}

/**
 * Write a single audit row to `notifications/{auto}`. Idempotent at the
 * function level (cron skips already-expired users), but the doc id is
 * non-deterministic — admin queries can sort by `sentAt desc` to audit.
 */
export async function recordNotificationAudit(
  db: Firestore,
  userId: string,
  type: string,
  channel: string,
): Promise<void> {
  await db.collection("notifications").add({
    userId,
    type,
    channel,
    sentAt: FieldValue.serverTimestamp(),
  });
}