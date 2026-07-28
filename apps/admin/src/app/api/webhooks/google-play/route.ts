import { createHash } from "crypto";
import {
  FieldValue,
  Timestamp,
  type DocumentReference,
  type Transaction,
} from "firebase-admin/firestore";
import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { setPremiumClaim } from "@/lib/custom-claims";
import {
  acknowledgeProduct,
  acknowledgeSubscription,
  mapSubscriptionStatus,
  verifyProduct,
  verifySubscription,
} from "@/lib/google-play";

export const runtime = "nodejs";

const GOOGLE_TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo";
const PACKAGE_NAME = process.env.GOOGLE_PLAY_PACKAGE_NAME || "";
const EXPECTED_PUSH_AUDIENCE = process.env.GOOGLE_PUBSUB_AUDIENCE || "";
const EXPECTED_PUSH_SERVICE_ACCOUNT =
  process.env.GOOGLE_PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL ||
  process.env.GOOGLE_PUBSUB_SERVICE_ACCOUNT_EMAIL ||
  "";
const LEGACY_LOCAL_TOKEN = process.env.GOOGLE_PUBSUB_TOKEN || "";
const LIFETIME_PRODUCT_IDS = new Set(
  (process.env.GOOGLE_PLAY_LIFETIME_PRODUCT_IDS || "lifetime_unlock")
    .split(",")
    .map((productId) => productId.trim())
    .filter(Boolean),
);
const ACKNOWLEDGEMENT_MAX_ATTEMPTS = 2;
const ACKNOWLEDGEMENT_INITIAL_BACKOFF_MS = 250;

/**
 * Tier level constants. Ordered by increasing entitlement value.
 * Maps Google Play product IDs to their tier level.
 */
export const SubscriptionTier = {
  FREE: 0,
  MONTHLY_VIP: 1,
  ANNUAL_VIP: 2,
  LIFETIME_VIP: 3,
} as const;
export type SubscriptionTier = (typeof SubscriptionTier)[keyof typeof SubscriptionTier];

export const TIER_NAMES: Record<SubscriptionTier, string> = {
  [SubscriptionTier.FREE]: "free",
  [SubscriptionTier.MONTHLY_VIP]: "monthly_vip",
  [SubscriptionTier.ANNUAL_VIP]: "annual_vip",
  [SubscriptionTier.LIFETIME_VIP]: "lifetime_vip",
};

/**
 * Maps Google Play productId → SubscriptionTier.
 * Entries are loaded from environment variables so operators can change
 * product IDs without a code deploy. Falls back to defaults when the env
 * var is not set.
 */
function buildTierMap(): Record<string, SubscriptionTier> {
  const raw = process.env.GOOGLE_PLAY_PRODUCT_ID_TIER_MAP;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, number>;
      const result: Record<string, SubscriptionTier> = {};
      for (const [productId, tier] of Object.entries(parsed)) {
        result[productId] = tier as SubscriptionTier;
      }
      return result;
    } catch {
      console.warn(
        "[GooglePlay Webhook] Invalid GOOGLE_PLAY_PRODUCT_ID_TIER_MAP env var; using defaults.",
      );
    }
  }
  return {
    monthly_vip: SubscriptionTier.MONTHLY_VIP,
    annual_vip: SubscriptionTier.ANNUAL_VIP,
    lifetime_vip: SubscriptionTier.LIFETIME_VIP,
  };
}
const TIER_MAP = buildTierMap();

/** Days credited as a loyalty bonus when upgrading between tiers. */
const UPGRADE_BONUS_DAYS = 7;

const SUBSCRIPTION_EVENT_NAMES: Record<number, string> = {
  1: "SUBSCRIPTION_RECOVERED",
  2: "SUBSCRIPTION_RENEWED",
  3: "SUBSCRIPTION_CANCELED",
  4: "SUBSCRIPTION_PURCHASED",
  5: "SUBSCRIPTION_ON_HOLD",
  6: "SUBSCRIPTION_IN_GRACE_PERIOD",
  7: "SUBSCRIPTION_RESTARTED",
  8: "SUBSCRIPTION_PRICE_CHANGE_CONFIRMED",
  9: "SUBSCRIPTION_DEFERRED",
  10: "SUBSCRIPTION_PAUSED",
  11: "SUBSCRIPTION_PAUSE_SCHEDULE_CHANGED",
  12: "SUBSCRIPTION_REVOKED",
  13: "SUBSCRIPTION_EXPIRED",
  19: "SUBSCRIPTION_PRICE_STEP_UP_CONSENT_UPDATED",
};

interface PubSubEnvelope {
  message: {
    data: string;
    messageId: string;
    publishTime?: string;
    attributes?: Record<string, string>;
  };
  subscription: string;
}

interface GooglePlayNotification {
  version?: string;
  packageName?: string;
  eventTimeMillis?: string;
  subscriptionNotification?: SubscriptionNotification;
  oneTimeProductNotification?: OneTimeProductNotification;
  voidedPurchaseNotification?: VoidedPurchaseNotification;
  testNotification?: { version?: string };
  versionNotification?: unknown;
}

interface SubscriptionNotification {
  version?: string;
  notificationType: number;
  purchaseToken: string;
  subscriptionId: string;
}

interface OneTimeProductNotification {
  version?: string;
  notificationType: number;
  purchaseToken: string;
  sku?: string;
  productId?: string;
  orderId?: string;
}

interface VoidedPurchaseNotification {
  version?: string;
  purchaseToken: string;
  orderId?: string;
  productType?: number;
  refundType?: number;
}

interface GoogleOidcClaims {
  aud?: string;
  iss?: string;
  email?: string;
  email_verified?: boolean | string;
  exp?: string;
}

type VerifiedProduct = {
  acknowledgementState?: number | null;
  obfuscatedExternalAccountId?: string | null;
  orderId?: string | null;
  purchaseState?: number | null;
};


class WebhookAuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * POST /api/webhooks/google-play
 * Receives wrapped Real-time Developer Notifications from Pub/Sub push.
 * A 2xx response acknowledges the message; processing failures return non-2xx
 * so Pub/Sub retries instead of silently dropping entitlement changes.
 */
export async function POST(req: Request) {
  try {
    await authenticatePubSubPush(req);
  } catch (error) {
    const authError =
      error instanceof WebhookAuthError
        ? error
        : new WebhookAuthError("Pub/Sub authentication failed.", 401);
    console.warn(`[GooglePlay Webhook] ${authError.message}`);
    return NextResponse.json(
      { ok: false, reason: "unauthorized" },
      { status: authError.status },
    );
  }

  let envelope: PubSubEnvelope;
  try {
    const body: unknown = await req.json();
    if (!isPubSubEnvelope(body)) {
      console.warn("[GooglePlay Webhook] Invalid Pub/Sub envelope.");
      return NextResponse.json(
        { ok: false, reason: "invalid_envelope" },
        { status: 200 },
      );
    }
    envelope = body;
  } catch {
    return NextResponse.json(
      { ok: false, reason: "invalid_body" },
      { status: 200 },
    );
  }

  let notification: GooglePlayNotification;
  try {
    const decoded = Buffer.from(envelope.message.data, "base64").toString(
      "utf-8",
    );
    const parsed: unknown = JSON.parse(decoded);
    if (!isRecord(parsed)) throw new Error("Notification is not an object.");
    notification = parsed as GooglePlayNotification;
  } catch (error) {
    console.warn(
      `[GooglePlay Webhook] Invalid base64 notification for message ${envelope.message.messageId}:`,
      error,
    );
    return NextResponse.json(
      { ok: false, reason: "invalid_notification" },
      { status: 200 },
    );
  }

  if (PACKAGE_NAME && notification.packageName !== PACKAGE_NAME) {
    console.warn(
      `[GooglePlay Webhook] Ignored package mismatch for message ${envelope.message.messageId}.`,
    );
    return NextResponse.json(
      { ok: false, reason: "package_mismatch" },
      { status: 200 },
    );
  }

  try {
    if (notification.subscriptionNotification) {
      await handleSubscriptionNotification(
        notification.subscriptionNotification,
        envelope,
      );
    } else if (notification.oneTimeProductNotification) {
      await handleOneTimeProductNotification(
        notification.oneTimeProductNotification,
        notification,
        envelope,
      );
    } else if (notification.voidedPurchaseNotification) {
      await handleVoidedPurchaseNotification(
        notification.voidedPurchaseNotification,
        notification,
        envelope,
      );
    } else if (notification.testNotification || notification.versionNotification) {
      console.info(
        `[GooglePlay Webhook] Test/version notification acknowledged: ${envelope.message.messageId}`,
      );
    } else {
      console.info(
        `[GooglePlay Webhook] Unsupported notification acknowledged: ${envelope.message.messageId}`,
      );
    }
  } catch (error) {
    console.error(
      `[GooglePlay Webhook] Processing failed for message ${envelope.message.messageId}:`,
      getErrorMessage(error),
    );
    return NextResponse.json(
      { ok: false, reason: "processing_failed" },
      { status: 500 },
    );
  }

  return NextResponse.json(
    { ok: true, messageId: envelope.message.messageId },
    { status: 200 },
  );
}

/**
 * Production accepts only Google's OIDC ID token. The legacy query-string
 * secret is intentionally limited to non-production local testing because URL
 * secrets leak into access logs and browser history.
 */
async function authenticatePubSubPush(req: Request): Promise<void> {
  const authorization = req.headers.get("authorization");
  if (authorization?.startsWith("Bearer ")) {
    if (!EXPECTED_PUSH_AUDIENCE || !EXPECTED_PUSH_SERVICE_ACCOUNT) {
      throw new WebhookAuthError(
        "GOOGLE_PUBSUB_AUDIENCE and GOOGLE_PUBSUB_PUSH_SERVICE_ACCOUNT_EMAIL must be configured.",
        503,
      );
    }

    const jwt = authorization.slice(7).trim();
    if (!jwt) throw new WebhookAuthError("Missing bearer token.", 401);

    const tokenInfoUrl = new URL(GOOGLE_TOKENINFO_URL);
    tokenInfoUrl.searchParams.set("id_token", jwt);
    const response = await fetch(tokenInfoUrl, { cache: "no-store" });
    if (!response.ok) {
      throw new WebhookAuthError("Google rejected the Pub/Sub OIDC token.", 401);
    }

    const claims = (await response.json()) as GoogleOidcClaims;
    const emailVerified =
      claims.email_verified === true || claims.email_verified === "true";
    const expiresAt = Number(claims.exp || 0);

    if (
      claims.aud !== EXPECTED_PUSH_AUDIENCE ||
      claims.iss !== "https://accounts.google.com" ||
      !emailVerified ||
      claims.email !== EXPECTED_PUSH_SERVICE_ACCOUNT ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= Math.floor(Date.now() / 1000)
    ) {
      throw new WebhookAuthError(
        "Pub/Sub OIDC claims did not match the configured endpoint and service account.",
        401,
      );
    }
    return;
  }

  if (process.env.NODE_ENV !== "production") {
    const localToken = new URL(req.url).searchParams.get("token");
    if (LEGACY_LOCAL_TOKEN && localToken === LEGACY_LOCAL_TOKEN) return;
  }

  throw new WebhookAuthError("Missing Pub/Sub OIDC bearer token.", 401);
}

async function handleSubscriptionNotification(
  notification: SubscriptionNotification,
  envelope: PubSubEnvelope,
): Promise<void> {
  const { purchaseToken, subscriptionId, notificationType } = notification;
  if (!purchaseToken || !subscriptionId || !Number.isInteger(notificationType)) {
    throw new Error("Incomplete subscription notification.");
  }

  const paymentDocId = hashPurchaseToken(purchaseToken);
  const paymentRef = adminDb.collection("payments").doc(paymentDocId);
  const [subscription, existingPayment] = await Promise.all([
    verifySubscription(subscriptionId, purchaseToken),
    paymentRef.get(),
  ]);

  const lineItems = subscription.lineItems || [];
  const matchingLineItem =
    lineItems.find((item) => item.productId === subscriptionId) || lineItems[0];
  const expiryMillis = matchingLineItem?.expiryTime
    ? new Date(matchingLineItem.expiryTime).getTime()
    : null;
  const expiryTime =
    expiryMillis != null && Number.isFinite(expiryMillis)
      ? Timestamp.fromMillis(expiryMillis)
      : null;
  const autoRenewing = !!matchingLineItem?.autoRenewingPlan;
  const eventName =
    SUBSCRIPTION_EVENT_NAMES[notificationType] ||
    `UNKNOWN_SUBSCRIPTION_EVENT_${notificationType}`;
  const status = paymentStatusForEvent(
    notificationType,
    mapSubscriptionStatus(subscription.subscriptionState),
  );
  const userId =
    subscription.externalAccountIdentifiers?.obfuscatedExternalAccountId ||
    existingPayment.data()?.userId ||
    null;

  const paymentData: Record<string, unknown> = {
    purchaseToken,
    productId: subscriptionId,
    purchaseType: "subscription",
    status,
    autoRenewing,
    cancelAtPeriodEnd: notificationType === 3 || !autoRenewing,
    expiryTime,
    notificationType,
    notificationName: eventName,
    lastPubSubMessageId: envelope.message.messageId,
    lastPubSubPublishTime: envelope.message.publishTime || null,
    verifiedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (userId) {
    paymentData.userId = userId;
    const userDoc = await adminDb.collection("users").doc(userId).get();
    if (userDoc.exists) paymentData.userEmail = userDoc.data()?.email || "";
  }

  if (notificationType === 12) {
    paymentData.refundReviewRequired = true;
    paymentData.refundFlaggedAt = FieldValue.serverTimestamp();
  }

  if (existingPayment.exists) {
    paymentData.orderId = existingPayment.data()?.orderId || paymentDocId;
    await paymentRef.set(paymentData, { merge: true });
  } else {
    await paymentRef.set({
      ...paymentData,
      orderId: paymentDocId,
      purchaseTime: FieldValue.serverTimestamp(),
      amount: 0,
      currency: "VND",
      createdAt: FieldValue.serverTimestamp(),
    });
  }

  if (userId) {
    // Determine tier from the incoming productId, then compare with stored tier.
    const newTier = TIER_MAP[subscriptionId] ?? SubscriptionTier.FREE;
    let upgradeFromTier: SubscriptionTier = SubscriptionTier.FREE;
    try {
      const userSnap = await adminDb.collection("users").doc(userId).get();
      if (userSnap.exists) {
        const storedTier = userSnap.get("subscriptionTier");
        upgradeFromTier =
          typeof storedTier === "number" ? (storedTier as SubscriptionTier) : SubscriptionTier.FREE;
      }
    } catch (fetchErr) {
      console.warn(
        `[GooglePlay Webhook] Could not read previous tier for uid=${userId}; assuming FREE.`,
        getErrorMessage(fetchErr),
      );
    }

    const result = await applySubscriptionEntitlement({
      userId,
      paymentDocId,
      notificationType,
      expiryTime,
      expiryMillis,
      autoRenewing,
      newTier,
      upgradeFromTier,
      bonusDays: UPGRADE_BONUS_DAYS,
    });

    const isUpgrade = result.upgradeDetected;
    const isDowngrade = result.downgradeDetected;

    if (result.shouldGrantPremium) {
      // Token refresh UX: the user's ID token still embeds the old claim set
      // until expiry (up to 1h) or a forced refresh via `user.getIdToken(true)`.
      // The mobile client should call that on next launch / paywall success.
      try {
        await setPremiumClaim(userId, true, newTier);
      } catch (claimError) {
        console.error(
          `[GooglePlay Webhook] setCustomUserClaims(grant tier=${newTier}) failed for ${userId}:`,
          getErrorMessage(claimError),
        );
      }
      if (isUpgrade) {
        console.info(
          `[GooglePlay Webhook] Upgrade entitlement granted: uid=${userId} fromTier=${upgradeFromTier} toTier=${newTier}.`,
        );
      } else if (isDowngrade) {
        console.info(
          `[GooglePlay Webhook] Downgrade entitlement applied: uid=${userId} fromTier=${upgradeFromTier} toTier=${newTier} remainingDays=${result.remainingDays}.`,
        );
      }
    } else if (result.shouldRevokePremium) {
      try {
        // Revoke both isPremium and tier — pass undefined tier so setPremiumClaim
        // drops the tier key alongside isPremium.
        await setPremiumClaim(userId, false);
      } catch (claimError) {
        console.error(
          `[GooglePlay Webhook] setCustomUserClaims(revoke) failed for ${userId}:`,
          getErrorMessage(claimError),
        );
      }
      if (isDowngrade) {
        console.info(
          `[GooglePlay Webhook] Downgrade cancellation finalised: uid=${userId} fromTier=${upgradeFromTier} toTier=${newTier}.`,
        );
      }
    }
  } else {
    console.warn(
      `[GooglePlay Webhook] No user mapping for ${eventName}; payment ${paymentDocId} requires reconciliation.`,
    );
  }

  if (
    notificationType === 4 &&
    subscription.acknowledgementState !==
      "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED"
  ) {
    await acknowledgeSubscription(subscriptionId, purchaseToken);
  }

  console.info(
    `[GooglePlay Webhook] Processed ${eventName} for message ${envelope.message.messageId}.`,
  );
}

interface EntitlementParams {
  userId: string;
  paymentDocId: string;
  notificationType: number;
  expiryTime: Timestamp | null;
  expiryMillis: number | null;
  autoRenewing: boolean;
  /** The tier the incoming subscription grants (from productId → tier map). */
  newTier: SubscriptionTier;
  /** The tier the user held before this event, or FREE if first purchase. */
  upgradeFromTier: SubscriptionTier;
  /**
   * Loyalty bonus days to credit on top of the verified Google Play expiry
   * when the incoming subscription is a tier upgrade. 0 (default) means no
   * bonus.
   */
  bonusDays?: number;
}

async function applySubscriptionEntitlement(
  params: EntitlementParams,
): Promise<{
  shouldGrantPremium: boolean;
  shouldRevokePremium: boolean;
  committed: boolean;
  upgradeDetected: boolean;
  downgradeDetected: boolean;
  remainingDays: number;
}> {
  const {
    userId,
    paymentDocId,
    notificationType,
    expiryTime,
    expiryMillis,
    autoRenewing,
    newTier,
    upgradeFromTier,
    bonusDays = 0,
  } = params;
  const userRef = adminDb.collection("users").doc(userId);
  const hasFutureExpiry =
    expiryTime != null && expiryMillis != null && expiryMillis > Date.now();

  const upgradeDetected = upgradeFromTier > 0 && newTier > upgradeFromTier;
  const downgradeDetected = upgradeFromTier > 0 && newTier < upgradeFromTier;

  // Loyalty bonus on tier upgrade: extend the verified Google Play expiry by
  // UPGRADE_BONUS_DAYS. Only applied when the user genuinely moves to a higher
  // tier (not on same-tier renewals or first-time purchases where there is no
  // previous entitlement to reward).
  const upgradeBonusMs = upgradeDetected && bonusDays > 0 ? bonusDays * 24 * 60 * 60 * 1000 : 0;
  const finalExpiryMillis =
    expiryMillis != null && upgradeBonusMs > 0 ? expiryMillis + upgradeBonusMs : expiryMillis;
  const finalExpiryTime =
    finalExpiryMillis != null && Number.isFinite(finalExpiryMillis)
      ? Timestamp.fromMillis(finalExpiryMillis)
      : expiryTime;

  // Compute remaining days for downgrade credit.
  let remainingDays = 0;
  if (downgradeDetected) {
    const userSnap = await userRef.get();
    const userData = userSnap.data() || {};
    const prevExpiry = userData.premiumExpiry;
    const prevExpiryMillis =
      prevExpiry instanceof Timestamp ? prevExpiry.toMillis() : null;
    if (prevExpiryMillis != null) {
      const remainingMs = prevExpiryMillis - Date.now();
      remainingDays = Math.max(0, Math.ceil(remainingMs / (1000 * 60 * 60 * 24)));
    }
    if (remainingDays > 0) {
      console.info(
        `[GooglePlay Webhook] Downgrade credit: uid=${userId} remainingDays=${remainingDays} (prevTier=${upgradeFromTier} newTier=${newTier}).`,
      );
    }
  }

  // Log upgrade detection.
  if (upgradeDetected) {
    console.info(
      `[GooglePlay Webhook] Upgrade detected: uid=${userId} prevTier=${upgradeFromTier} newTier=${newTier}.`,
    );
    if (upgradeBonusMs > 0 && finalExpiryMillis != null) {
      console.info(
        `[GooglePlay Webhook] Upgrade bonus applied: uid=${userId} bonusDays=${bonusDays} verifiedExpiry=${new Date(expiryMillis!).toISOString()} finalExpiry=${new Date(finalExpiryMillis).toISOString()}.`,
      );
    }
  }

  const baseUpdate = {
    updatedAt: FieldValue.serverTimestamp(),
    subscriptionAutoRenewing: autoRenewing,
    subscriptionTier: newTier,
  };
  let entitlementUpdate: Record<string, unknown>;
  let shouldGrantPremium = false;
  let shouldRevokePremium = false;

  switch (notificationType) {
    case 1: // recovered
    case 2: // renewed
    case 4: // purchased
    case 7: // restarted
      if (!hasFutureExpiry) {
        throw new Error("Verified active subscription has no future expiry.");
      }
      entitlementUpdate = {
        ...baseUpdate,
        isPremium: true,
        premiumExpiry: finalExpiryTime,
        activeSubscriptionId: paymentDocId,
        cancelAtPeriodEnd: !autoRenewing,
        subscriptionInGracePeriod: false,
        subscriptionWarning: null,
        refundReviewRequired: false,
      };
      shouldGrantPremium = true;
      break;

    case 3: // canceled: access remains until the verified period end
      if (hasFutureExpiry) {
        entitlementUpdate = {
          ...baseUpdate,
          isPremium: true,
          premiumExpiry: finalExpiryTime,
          activeSubscriptionId: paymentDocId,
          cancelAtPeriodEnd: true,
          subscriptionInGracePeriod: false,
        };
        shouldGrantPremium = true;
      } else {
        entitlementUpdate = revokedEntitlement(baseUpdate, newTier);
        shouldRevokePremium = true;
      }
      break;

    case 6: // grace period: keep access while Google retries payment
      if (!hasFutureExpiry) {
        throw new Error("Grace-period subscription has no future expiry.");
      }
      entitlementUpdate = {
        ...baseUpdate,
        isPremium: true,
        premiumExpiry: finalExpiryTime,
        activeSubscriptionId: paymentDocId,
        cancelAtPeriodEnd: !autoRenewing,
        subscriptionInGracePeriod: true,
        subscriptionWarning: "billing_grace_period",
      };
      shouldGrantPremium = true;
      break;

    case 12: // revoked: remove access immediately and flag refund review
      entitlementUpdate = {
        ...revokedEntitlement(baseUpdate, SubscriptionTier.FREE),
        refundReviewRequired: true,
        refundFlaggedAt: FieldValue.serverTimestamp(),
      };
      shouldRevokePremium = true;
      break;

    case 13: // expired
      entitlementUpdate = revokedEntitlement(baseUpdate, SubscriptionTier.FREE);
      shouldRevokePremium = true;
      break;

    default:
      // Other RTDN events are recorded in payments but do not independently
      // change entitlement; a later lifecycle event remains authoritative.
      return {
        shouldGrantPremium,
        shouldRevokePremium,
        committed: false,
        upgradeDetected: false,
        downgradeDetected: false,
        remainingDays: 0,
      };
  }

  let committed = false;
  await adminDb.runTransaction(async (transaction) => {
    const userSnapshot = await transaction.get(userRef);
    if (!userSnapshot.exists) {
      // A delayed Pub/Sub delivery must never recreate a profile after account deletion.
      console.warn(
        `[GooglePlay Webhook] Skipped entitlement update for deleted/missing user ${userId}.`,
      );
      return;
    }

    const userData = userSnapshot.data() || {};
    const currentSubscriptionId =
      typeof userData.activeSubscriptionId === "string"
        ? userData.activeSubscriptionId
        : null;
    const eventBelongsToDifferentSubscription =
      currentSubscriptionId != null && currentSubscriptionId !== paymentDocId;

    if (eventBelongsToDifferentSubscription) {
      const revokesAccess = [3, 12, 13].includes(notificationType);
      const currentExpiry = userData.premiumExpiry;
      const currentExpiryMillis =
        currentExpiry instanceof Timestamp ? currentExpiry.toMillis() : null;
      const incomingIsOlder =
        expiryMillis == null ||
        (currentExpiryMillis != null && currentExpiryMillis > expiryMillis);

      if (revokesAccess || incomingIsOlder) {
        console.warn(
          `[GooglePlay Webhook] Skipped stale event for payment ${paymentDocId}; user ${userId} has a newer active subscription.`,
        );
        return;
      }
    }

    transaction.update(userRef, entitlementUpdate);
    committed = true;
  });

  return {
    shouldGrantPremium,
    shouldRevokePremium,
    committed,
    upgradeDetected,
    downgradeDetected,
    remainingDays,
  };
}

function revokedEntitlement(
  baseUpdate: Record<string, unknown>,
  newTier: SubscriptionTier = SubscriptionTier.FREE,
) {
  return {
    ...baseUpdate,
    isPremium: false,
    premiumExpiry: null,
    activeSubscriptionId: null,
    cancelAtPeriodEnd: false,
    subscriptionInGracePeriod: false,
    subscriptionWarning: null,
    subscriptionTier: newTier,
  };
}

async function handleOneTimeProductNotification(
  notification: OneTimeProductNotification,
  raw: GooglePlayNotification,
  envelope: PubSubEnvelope,
): Promise<void> {
  const productId = notification.productId || notification.sku;
  const { purchaseToken, notificationType } = notification;
  if (
    !purchaseToken ||
    !productId ||
    !Number.isInteger(notificationType)
  ) {
    throw new Error("Incomplete one-time product notification.");
  }

  const paymentLookup = await findOneTimePayment(purchaseToken);
  const { paymentDocId, paymentRef } = paymentLookup;
  const existingPayment = paymentLookup.snapshot;
  const existingPaymentData = existingPayment.data();
  const alreadyProcessed =
    existingPayment.exists &&
    (existingPaymentData?.acknowledged === true ||
      existingPaymentData?.status === "refunded");
  if (alreadyProcessed) {
    console.info(
      `[GooglePlay Webhook] Already processed one-time purchase ${paymentDocId}; skipping verification, acknowledgement, and entitlement grant.`,
    );
    return;
  }

  const product = await verifyOneTime(productId, purchaseToken, paymentDocId);
  const purchaseState = product.purchaseState;
  if (notificationType !== 1 || purchaseState !== 0) {
    console.warn(
      `[GooglePlay Webhook] One-time purchase ${paymentDocId} is not completed: product=${productId} state=${purchaseState} notificationType=${notificationType}.`,
    );
    if (purchaseState === 1) {
      await paymentRef.set(
        {
          purchaseTokenHash: paymentDocId,
          productId,
          purchaseType: "inapp",
          status: "cancelled",
          orderId: notification.orderId || product.orderId || paymentDocId,
          notificationType,
          packageName: raw.packageName || null,
          lastPubSubMessageId: envelope.message.messageId,
          lastPubSubPublishTime: envelope.message.publishTime || null,
          verifiedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    }
    return;
  }

  const userId = product.obfuscatedExternalAccountId || null;
  const orderId = notification.orderId || product.orderId || paymentDocId;

  // Google auto-refunds completed one-time purchases that remain unacknowledged
  // for three days. Acknowledge before writing payment or entitlement state;
  // failures bubble to Pub/Sub as a non-2xx response for redelivery.
  if (product.acknowledgementState !== 1) {
    await acknowledgeOneTimeWithRetry(productId, purchaseToken, paymentDocId);
  }

  await recordOneTimePurchase({
    paymentRef,
    paymentDocId,
    productId,
    userId,
    orderId,
    notification,
    raw,
    envelope,
  });

  // If the one-time purchase was a lifetime product, set the premium claim
  // with the lifetime tier. The user document write happens inside the transaction
  // above; this mirrors the same intent into the JWT so the next
  // authenticated request gets the fast-path rule check.
  if (userId && isLifetimeProduct(productId)) {
    try {
      await setPremiumClaim(userId, true, SubscriptionTier.LIFETIME_VIP);
    } catch (claimError) {
      console.error(
        `[GooglePlay Webhook] setCustomUserClaims(lifetime grant) failed for ${userId}:`,
        getErrorMessage(claimError),
      );
    }
  }

  console.info(
    `[GooglePlay Webhook] Processed one-time purchase ${paymentDocId}: product=${productId} order=${orderId} user=${userId || "unmapped"}.`,
  );
}

async function verifyOneTime(
  productId: string,
  purchaseToken: string,
  paymentDocId: string,
): Promise<VerifiedProduct> {
  try {
    return (await verifyProduct(productId, purchaseToken)) as VerifiedProduct;
  } catch (error) {
    console.error(
      `[GooglePlay Webhook] One-time verification failed ${paymentDocId}: product=${productId}.`,
      getErrorMessage(error),
    );
    throw error;
  }
}

async function acknowledgeOneTimeWithRetry(
  productId: string,
  purchaseToken: string,
  paymentDocId: string,
): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= ACKNOWLEDGEMENT_MAX_ATTEMPTS; attempt++) {
    try {
      await acknowledgeProduct(productId, purchaseToken);
      console.info(
        `[GooglePlay Webhook] Acknowledged inapp ${paymentDocId}: product=${productId} attempt=${attempt}.`,
      );
      return;
    } catch (error) {
      lastError = error;
      const canRetry =
        attempt < ACKNOWLEDGEMENT_MAX_ATTEMPTS && isTransientGoogleError(error);
      if (!canRetry) break;
      await delay(ACKNOWLEDGEMENT_INITIAL_BACKOFF_MS * 2 ** (attempt - 1));
    }
  }

  console.error(
    `[GooglePlay Webhook] Failed to acknowledge inapp ${paymentDocId}: product=${productId}.`,
    getErrorMessage(lastError),
  );
  throw new Error("Google Play one-time purchase acknowledgement failed.");
}

async function recordOneTimePurchase({
  paymentRef,
  paymentDocId,
  productId,
  userId,
  orderId,
  notification,
  raw,
  envelope,
}: {
  paymentRef: DocumentReference;
  paymentDocId: string;
  productId: string;
  userId: string | null;
  orderId: string;
  notification: OneTimeProductNotification;
  raw: GooglePlayNotification;
  envelope: PubSubEnvelope;
}): Promise<void> {
  const userRef = userId ? adminDb.collection("users").doc(userId) : null;

  await adminDb.runTransaction(async (transaction) => {
    const paymentSnapshot = await transaction.get(paymentRef);
    const userSnapshot = userRef ? await transaction.get(userRef) : null;
    const existingPayment = paymentSnapshot.data() || {};

    if (
      paymentSnapshot.exists &&
      (existingPayment.acknowledged === true ||
        existingPayment.status === "refunded")
    ) {
      console.info(
        `[GooglePlay Webhook] One-time payment ${paymentDocId} was committed by another delivery; entitlement grant skipped.`,
      );
      return;
    }

    const paymentData: Record<string, unknown> = {
      purchaseTokenHash: paymentDocId,
      productId,
      purchaseType: "inapp",
      status: "active",
      orderId,
      userId,
      amount: 0,
      currency: "VND",
      notificationType: notification.notificationType,
      packageName: raw.packageName || null,
      acknowledged: true,
      acknowledgedAt: FieldValue.serverTimestamp(),
      lastPubSubMessageId: envelope.message.messageId,
      lastPubSubPublishTime: envelope.message.publishTime || null,
      verifiedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      createdAt: FieldValue.serverTimestamp(),
    };

    if (userSnapshot?.exists) {
      paymentData.userEmail = userSnapshot.data()?.email || "";
    }
    transaction.set(paymentRef, paymentData, { merge: true });

    if (!userRef || !userSnapshot?.exists) {
      console.warn(
        `[GooglePlay Webhook] No user mapping for one-time purchase ${paymentDocId}; payment recorded for reconciliation.`,
      );
      return;
    }

    if (isLifetimeProduct(productId)) {
      grantLifetimePremium(transaction, userRef);
    } else {
      grantConsumable(transaction, userRef, productId);
    }
  });
}

function grantLifetimePremium(
  transaction: Transaction,
  userRef: DocumentReference,
): void {
  transaction.update(userRef, {
    isPremium: true,
    isLifetime: true,
    premiumExpiry: null,
    activeSubscriptionId: null,
    purchasedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
}

function grantConsumable(
  transaction: Transaction,
  userRef: DocumentReference,
  productId: string,
): void {
  transaction.set(
    userRef,
    {
      purchasedProducts: {
        [productId]: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
}

async function handleVoidedPurchaseNotification(
  notification: VoidedPurchaseNotification,
  raw: GooglePlayNotification,
  envelope: PubSubEnvelope,
): Promise<void> {
  const { purchaseToken, orderId } = notification;
  if (!purchaseToken) throw new Error("Incomplete voided purchase notification.");

  const paymentDocId = hashPurchaseToken(purchaseToken);
  const paymentRef = adminDb.collection("payments").doc(paymentDocId);
  const paymentSnapshot = await paymentRef.get();
  const paymentData = paymentSnapshot.data() || {};
  const userId = typeof paymentData.userId === "string" ? paymentData.userId : null;
  const productId =
    typeof paymentData.productId === "string" ? paymentData.productId : null;
  const purchaseType = paymentData.purchaseType;

  await paymentRef.set(
    {
      purchaseTokenHash: paymentDocId,
      orderId: orderId || paymentData.orderId || paymentDocId,
      status: "refunded",
      refundType: notification.refundType ?? null,
      productType: notification.productType ?? null,
      packageName: raw.packageName || null,
      lastPubSubMessageId: envelope.message.messageId,
      lastPubSubPublishTime: envelope.message.publishTime || null,
      refundedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  if (purchaseType === "subscription") {
    console.warn(
      `[GooglePlay Webhook] Voided subscription payment ${paymentDocId} recorded; subscription revocation is handled by subscriptionNotification events.`,
    );
    return;
  }

  if (!userId || !productId) {
    console.warn(
      `[GooglePlay Webhook] Voided purchase ${paymentDocId} recorded without entitlement revocation: user=${userId || "unmapped"} product=${productId || "unknown"}.`,
    );
    return;
  }

  await revokeOneTimeEntitlement(userId, productId, paymentDocId);
  console.warn(
    `[GooglePlay Webhook] Revoked voided purchase ${paymentDocId}: product=${productId} order=${orderId || paymentData.orderId || "unknown"} user=${userId}.`,
  );
}

async function revokeOneTimeEntitlement(
  userId: string,
  productId: string,
  paymentDocId: string,
): Promise<void> {
  const userRef = adminDb.collection("users").doc(userId);
  let lifetimeRevoked = false;

  await adminDb.runTransaction(async (transaction) => {
    const userSnapshot = await transaction.get(userRef);
    if (!userSnapshot.exists) {
      console.warn(
        `[GooglePlay Webhook] Skipped voided entitlement revocation for missing user ${userId}; payment=${paymentDocId}.`,
      );
      return;
    }

    if (isLifetimeProduct(productId)) {
      transaction.update(userRef, {
        isPremium: false,
        isLifetime: false,
        premiumExpiry: null,
        activeSubscriptionId: null,
        subscriptionTier: SubscriptionTier.FREE,
        refundReviewRequired: true,
        refundFlaggedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      lifetimeRevoked = true;
      return;
    }

    transaction.update(userRef, {
      purchasedProducts: {
        [productId]: FieldValue.delete(),
      },
      refundReviewRequired: true,
      refundFlaggedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
  });

  if (lifetimeRevoked) {
    try {
      await setPremiumClaim(userId, false);
    } catch (claimError) {
      console.error(
        `[GooglePlay Webhook] setCustomUserClaims(lifetime revoke) failed for ${userId}:`,
        getErrorMessage(claimError),
      );
    }
  }
}

function isLifetimeProduct(productId: string): boolean {
  return LIFETIME_PRODUCT_IDS.has(productId);
}

async function findOneTimePayment(
  purchaseToken: string,
): Promise<{
  paymentDocId: string;
  paymentRef: DocumentReference;
  snapshot: FirebaseFirestore.DocumentSnapshot;
  exists: boolean;
}> {
  const paymentDocId = hashPurchaseToken(purchaseToken);
  const paymentRef = adminDb.collection("payments").doc(paymentDocId);
  const snapshot = await paymentRef.get();
  return { paymentDocId, paymentRef, snapshot, exists: snapshot.exists };
}

function isTransientGoogleError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return true;
  const candidate = error as { code?: unknown; response?: { status?: unknown } };
  const status = Number(candidate.response?.status ?? candidate.code);
  return !Number.isFinite(status) || status === 408 || status === 429 || status >= 500;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message.slice(0, 300);
  return "Unknown error";
}

function paymentStatusForEvent(
  notificationType: number,
  verifiedStatus: "active" | "cancelled" | "expired" | "pending",
): string {
  if (notificationType === 12) return "refunded";
  if (notificationType === 13) return "expired";
  if (notificationType === 3) return "cancelled";
  if ([1, 2, 4, 6, 7].includes(notificationType)) return "active";
  return verifiedStatus;
}

function hashPurchaseToken(purchaseToken: string): string {
  return createHash("sha256").update(purchaseToken).digest("hex").slice(0, 40);
}

function isPubSubEnvelope(value: unknown): value is PubSubEnvelope {
  if (!isRecord(value) || !isRecord(value.message)) return false;
  return (
    typeof value.subscription === "string" &&
    typeof value.message.data === "string" &&
    value.message.data.length > 0 &&
    typeof value.message.messageId === "string" &&
    value.message.messageId.length > 0
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
