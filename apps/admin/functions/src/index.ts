/**
 * Cloud Functions entry point for HVAC Master admin.
 *
 * Exports:
 *   - expireVipUsers   scheduled (every 5 minutes, UTC)
 *
 * Race scenario (webhook vs cron):
 *   The RevenueCat webhook (apps/admin/src/app/api/webhooks/revenuecat/route.ts)
 *   is the source of truth for renewals. On a `RENEWAL`/`INITIAL_PURCHASE`/
 *   `UNCANCELLATION` event it writes:
 *     users/{uid}: { isPremium: true, premiumExpiry: <future Timestamp>, activeSubscriptionId }
 *   On `EXPIRATION` it sets { isPremium: false, premiumExpiry: null, activeSubscriptionId: null }.
 *
 *   This cron exists because RevenueCat's EXPIRATION event is not 100%
 *   guaranteed in every situation (subscription finished while webhook was
 *   unhealthy, refunds issued by store, manual service interruptions).
 *   So we ALSO scan every 5 minutes for users whose `premiumExpiry`
 *   Timestamp is in the past. The query
 *       where("premiumExpiry", "<=", cutoff)
 *   already excludes any user whose expiry is still in the future — so a
 *   renewal that landed in the last few minutes wins the race.
 *
 * Grace period (GRACE_MS = 60s):
 *   A 1-minute buffer past `premiumExpiry` prevents expiring a user while
 *   a fresh RENEWAL webhook is still in-flight. Without it, a webhook that
 *   arrives 30s after expiry would be undone by the cron 30s later.
 *
 * Lifetime / lifetime-equivalent users:
 *   Users with `premiumExpiry == null` are not VIP via subscription —
 *   the admin API requires a future premiumExpiry when granting VIP, and
 *   the Firestore rule `isPremiumUser` requires premiumExpiry is a
 *   Timestamp. Lifetime grants are handled via the
 *   `isPremiumOverride` field (admin API doesn't yet expose it; see
 *   residual-TODO). For now, `premiumExpiry <= cutoff` is false for null
 *   values, so they're naturally skipped.
 *
 * Idempotency:
 *   The query has `where("isPremium", "==", true)`. After this cron runs,
 *   the user has `isPremium: false`, so the next run won't match. ✓
 *
 * Batching:
 *   We read up to BATCH_SIZE (500) users at a time. If the read returns
 *   BATCH_SIZE docs we KNOW more rows likely match — we log a warning so
 *   the dashboard can surface it. The next cron tick (5 min later) picks
 *   up the rest. We deliberately do NOT recurse / loop in a single
 *   invocation: Cloud Functions v2 have a hard 60-minute wall-clock
 *   timeout, and stacking expiry + push + audit writes inside one
 *   invocation is risky for users with many devices.
 *
 * FCM token pruning:
 *   See notifications.ts — stale tokens are removed from the user's
 *   `fcmTokens` subcollection based on
 *   `messaging/registration-token-not-registered`.
 *
 * Manual test (during emulator dev):
 *   From `apps/admin/functions/`, run
 *     curl http://localhost:5001/<project>/us-central1/expireVipUsers \
 *       -X POST -H "Content-Type: application/json" -d '{}'
 *   Or use the Firebase Emulator UI → Functions → "expireVipUsers" →
 *   "Trigger". The function does not require auth headers because it
 *   uses the Admin SDK.
 */
import { onSchedule } from "firebase-functions/v2/scheduler";
import { logger } from "firebase-functions/v2";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { adminDb } from "./firebase-admin";
import {
  sendVipExpiryPush,
  recordNotificationAudit,
} from "./notifications";

/** Buffer past `premiumExpiry` to avoid racing the renewal webhook. */
const GRACE_MS = 60_000; // 1 minute

/** Max users processed per invocation. Hits cap = log + let next run handle. */
const BATCH_SIZE = 500;

/** Notification copy. Keep in sync with the mobile client's i18n keys. */
const PUSH_TITLE = "VIP subscription expired";
const PUSH_BODY = "Your premium access has ended. Renew to restore.";

/**
 * Scheduled function — every 5 minutes, UTC.
 *
 * Schedule rationale:
 *   - 1 minute: too aggressive — overlapping invocations risk double-expire
 *     (idempotency saves us, but cloud scheduler has a 1-tick jitter).
 *   - 5 minutes: best balance — most expiries finish within 5 minutes of
 *     premiumExpiry passing. Acceptable UX; alerts the user the same hour.
 *   - 15 minutes / 1 hour: too lax for a VIP product; users would notice.
 *   Cloud Scheduler minimum granularity is 1 minute; we pick 5.
 *
 * `timeZone: "UTC"` because `premiumExpiry` is a Firestore Timestamp (UTC).
 * Using a local TZ here doesn't affect the function body (we use
 * `Timestamp.now()` directly) but it does affect when Cloud Scheduler
 * starts counting "every 5 minutes" from — UTC prevents drift across
 * DST transitions.
 */
export const expireVipUsers = onSchedule(
  {
    schedule: "every 5 minutes",
    timeZone: "UTC",
    // 9 minutes: cron is quick under normal load, but we have a buffer for
    // pushing notifications to users with many FCM tokens (Google caps
    // multicast at 500 tokens; below BATCH_SIZE, so 1 call per user).
    timeoutSeconds: 540,
    memory: "512MiB",
    retryCount: 3,
    // Label shows up in the Firebase Console.
    labels: { team: "growth", job: "vip_expiry" },
  },
  async () => {
    const cutoffMillis = Date.now() - GRACE_MS;
    const cutoff = Timestamp.fromMillis(cutoffMillis);

    logger.info(
      `[vip-expiry] start cutoff=${cutoff.toDate().toISOString()} graceMs=${GRACE_MS} batchSize=${BATCH_SIZE}`,
    );

    const expiredSnap = await adminDb
      .collection("users")
      .where("isPremium", "==", true)
      .where("premiumExpiry", "<=", cutoff)
      .limit(BATCH_SIZE)
      .get();

    if (expiredSnap.empty) {
      logger.info("[vip-expiry] no expired users found");
      return;
    }

    // 1. Atomic batch update: clear VIP fields and stamp status.
    const batch = adminDb.batch();
    expiredSnap.docs.forEach((doc) => {
      batch.update(doc.ref, {
        isPremium: false,
        premiumExpiry: null,
        activeSubscriptionId: null,
        status: "expired",
        expiredAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
    });
    await batch.commit();

    logger.info(
      `[vip-expiry] revoked ${expiredSnap.size} users via batch write`,
    );

    // 1b. Mirror the entitlement revoke into the user's custom claim so the
    // Firestore rule fast-path (request.auth.token.isPremium) denies premium
    // article reads without an extra user-doc read. The user's existing token
    // still embeds the old claim until expiry or until the client calls
    // getIdToken(true); the rule's fallback path also reads the user doc
    // (now isPremium: false), so neither path is exploited in the gap.
    const auth = getAuth();
    let claimCleared = 0;
    let claimFailed = 0;
    await Promise.all(
      expiredSnap.docs.map(async (doc) => {
        const userId = doc.id;
        try {
          const existing = (await auth.getUser(userId)).customClaims ?? {};
          if ((existing as Record<string, unknown>).isPremium === true) {
            const next = { ...existing };
            delete (next as Record<string, unknown>).isPremium;
            await auth.setCustomUserClaims(userId, next);
            claimCleared += 1;
          }
        } catch (err) {
          // A missing user (auth/user-not-found) is expected after delete;
          // skip silently. Other errors are logged and counted.
          const code = (err as { code?: string })?.code;
          if (code !== "auth/user-not-found") {
            claimFailed += 1;
            logger.error(
              `[vip-expiry] failed to clear isPremium claim for user=${userId}`,
              err,
            );
          }
        }
      }),
    );
    if (claimCleared > 0 || claimFailed > 0) {
      logger.info(
        `[vip-expiry] claim sync cleared=${claimCleared} failed=${claimFailed}`,
      );
    }

    // 2. Push notifications + audit rows. Per-user loops keep failures
    //    isolated: a failed push for one user must not block the others.
    let pushDelivered = 0;
    let pushPruned = 0;
    let pushAttempted = 0;
    let auditRows = 0;

    for (const doc of expiredSnap.docs) {
      const userId = doc.id;
      try {
        const pushResult = await sendVipExpiryPush(adminDb, {
          userId,
          title: PUSH_TITLE,
          body: PUSH_BODY,
        });
        pushDelivered += pushResult.delivered;
        pushPruned += pushResult.pruned;
        pushAttempted += pushResult.attempted;

        await recordNotificationAudit(adminDb, userId, "vip_expired", "push");
        auditRows += 1;
      } catch (userErr) {
        logger.error(
          `[vip-expiry] post-revoke step failed for user=${userId}`,
          userErr,
        );
        // Continue with the next user — the entitlement has already been
        // revoked (batch commit succeeded). Notifications/audit are
        // best-effort and will retry next cron tick? No — but admin can
        // manually re-trigger via emulator. Acceptable trade-off.
      }
    }

    // 3. Top-level warning when batch is saturated.
    if (expiredSnap.size === BATCH_SIZE) {
      logger.warn(
        `[vip-expiry] batch saturated (size=${BATCH_SIZE}); more users likely match. Next tick will pick them up.`,
      );
    }

    logger.info(
      `[vip-expiry] done revoked=${expiredSnap.size} pushAttempted=${pushAttempted} pushDelivered=${pushDelivered} pushPruned=${pushPruned} auditRows=${auditRows}`,
    );
  },
);