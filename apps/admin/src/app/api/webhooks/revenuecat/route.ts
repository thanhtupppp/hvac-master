import { NextResponse } from "next/server";
import { adminDb } from "@/lib/firebase-admin";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { timingSafeEqual } from "crypto";

/**
 * POST /api/webhooks/revenuecat
 *
 * RevenueCat sends webhook events for all store purchases (Google Play, Apple, etc.).
 * RevenueCat dashboard → Integration → Webhooks: set the webhook URL and a custom
 * "Webhook Secret" (a shared secret you define). RevenueCat sends this secret in the
 * HTTP `Authorization` header as a bearer token: `Authorization: Bearer <secret>`.
 *
 * This replaces the Google Play webhook for user entitlement management.
 * The Google Play webhook is kept for product acknowledgement only (which must be
 * done per-platform to prevent auto-refunds).
 *
 * RevenueCat event docs: https://www.revenuecat.com/docs/webhooks
 */
export async function POST(req: Request) {
  // 1. Verify Authorization header (simple shared-secret bearer token)
  const webhookSecret = process.env.REVENUECAT_WEBHOOK_SECRET;
  if (!webhookSecret) {
    console.error(
      "[RevenueCat Webhook] REVENUECAT_WEBHOOK_SECRET not configured.",
    );
    return NextResponse.json(
      { error: "Webhook not configured." },
      { status: 503 },
    );
  }

  const authHeader = req.headers.get("authorization");
  if (!authHeader) {
    console.warn("[RevenueCat Webhook] Missing Authorization header.");
    return NextResponse.json({ error: "Missing auth." }, { status: 401 });
  }

  const receivedToken = authHeader.startsWith("Bearer ")
    ? authHeader.slice(7)
    : authHeader;

  // Timing-safe comparison to prevent timing attacks
  const encoder = new TextEncoder();
  try {
    const receivedBuf = encoder.encode(receivedToken);
    const expectedBuf = encoder.encode(webhookSecret);
    if (
      receivedBuf.length !== expectedBuf.length ||
      !timingSafeEqual(receivedBuf, expectedBuf)
    ) {
      console.warn("[RevenueCat Webhook] Invalid Authorization token.");
      return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
    }
  } catch {
    console.warn("[RevenueCat Webhook] Authorization comparison failed.");
    return NextResponse.json({ error: "Auth error." }, { status: 401 });
  }

  // 2. Parse payload
  let rawBody: string;
  try {
    rawBody = await req.text();
  } catch {
    return NextResponse.json({ error: "Invalid body." }, { status: 400 });
  }

  let payload: RevenueCatWebhookPayload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  const event = payload.event;
  if (!event) {
    console.warn("[RevenueCat Webhook] No event in payload.");
    return NextResponse.json({ error: "No event." }, { status: 200 });
  }

  const {
    event_id,
    event_type,
    app_user_id: userId,
    product_id: productId,
    entitlement_id: entitlementId,
    entitlement_ids: entitlementIds = [],
    store,
    expiration_at_ms: expirationAtMs,
    purchase_at_ms: purchaseAtMs,
    period_type: periodType,
    is_trial_conversion: isTrialConversion,
    price_in_purchased_currency: priceInPurchasedCurrency,
    iso_currency_code: isoCurrencyCode,
    transaction_id: transactionId,
    original_transaction_id: originalTransactionId,
    auto_renewing: autoRenewing,
  } = event;

  console.log(
    `[RevenueCat Webhook] event_id=${event_id} type=${event_type} user=${userId} product=${productId}`,
  );

  // Only process VIP entitlement events
  const vipEntitlementId =
    entitlementId ||
    entitlementIds.find(
      (id) =>
        id.toLowerCase().includes("vip") ||
        id.toLowerCase().includes("premium"),
    ) ||
    entitlementIds[0];

  if (!userId || !vipEntitlementId) {
    console.log(
      "[RevenueCat Webhook] Skipping — no userId or VIP entitlement.",
    );
    return NextResponse.json(
      { ok: true, reason: "no_vip_entitlement" },
      { status: 200 },
    );
  }

  // 3. Derive a stable payment doc ID.
  // Use original_transaction_id when available — it stays the same across all
  // renewals of the same subscription. Fall back to event_id.
  // We deliberately do NOT use transaction_id as it changes every billing cycle
  // (same problem as latestOrderId in the old Google Play webhook).
  const stableId = originalTransactionId || event_id;
  const paymentDocId = stableId;

  // 4. Idempotency check — skip if this event was already processed
  // Use transaction to prevent race condition when two identical events arrive simultaneously.
  let isDuplicate = false;
  try {
    await adminDb.runTransaction(async (tx) => {
      const paymentRef = adminDb.collection("payments").doc(paymentDocId);
      const existingPayment = await tx.get(paymentRef);
      if (
        existingPayment.exists &&
        existingPayment.data()?.revenuecatEventId === event_id
      ) {
        console.log(
          `[RevenueCat Webhook] Duplicate event ${event_id} — skipping.`,
        );
        isDuplicate = true;
        return;
      }
      // Payment will be written below outside transaction
    });
    if (isDuplicate) {
      return NextResponse.json(
        { ok: true, event_id, skipped: "duplicate" },
        { status: 200 },
      );
    }
  } catch (err) {
    console.warn("[RevenueCat Webhook] Idempotency check failed:", err);
    // Continue anyway — don't block on read errors
  }

  // 5. Determine VIP status from event type
  const isGranting = isVipGrantingEvent(event_type, isTrialConversion);
  const isDefinitelyRevoking = isDefinitelyRevokingEvent(event_type);

  // 5. Upsert payment record
  const expiryTime = expirationAtMs
    ? Timestamp.fromMillis(expirationAtMs)
    : null;
  const purchaseTime = purchaseAtMs
    ? Timestamp.fromMillis(purchaseAtMs)
    : FieldValue.serverTimestamp();

  try {
    const paymentRef = adminDb.collection("payments").doc(paymentDocId);

    await paymentRef.set(
      {
        revenuecatEventId: event_id,
        revenuecatTransactionId: transactionId,
        revenuecatOriginalTransactionId: originalTransactionId || null,
        purchaseToken: originalTransactionId || transactionId || event_id,
        productId,
        purchaseType: store === "GOOGLE_PLAY" ? "subscription" : "inapp",
        entitlementId: vipEntitlementId,
        store,
        status: isGranting
          ? "active"
          : isDefinitelyRevoking
            ? "expired"
            : "pending",
        // autoRenewing: false only when user has cancelled (not for grace-period
        // BILLING_ISSUE which still has time left).
        autoRenewing: autoRenewing ?? null,
        expiryTime,
        purchaseTime,
        // RevenueCat sends price_in_purchased_currency (amount in the currency the
        // user was charged). price_in_app_currency is the USD base price — wrong.
        amount: priceInPurchasedCurrency ?? 0,
        currency: isoCurrencyCode ?? null,
        periodType: periodType || "normal",
        isTrialConversion: isTrialConversion || false,
        revenuecatEventType: event_type,
        verifiedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    // Backfill user email if available
    try {
      const userDoc = await adminDb.collection("users").doc(userId).get();
      if (userDoc.exists) {
        await paymentRef.update({
          userId,
          userEmail: userDoc.data()?.email || "",
        });
      }
    } catch (userErr) {
      console.warn("[RevenueCat Webhook] User email backfill failed:", userErr);
    }
  } catch (err) {
    console.error("[RevenueCat Webhook] Failed to write payment doc:", err);
    // Do not continue to VIP update if payment write fails — prevents inconsistent state.
    return NextResponse.json(
      { error: "Payment write failed." },
      { status: 500 },
    );
  }

  // 7. Update user VIP entitlement
  try {
    if (isGranting) {
      await grantVip(userId, paymentDocId, expiryTime, productId);
    } else if (isDefinitelyRevoking) {
      await revokeVip(userId);
    }
  } catch (err) {
    console.error("[RevenueCat Webhook] VIP update failed:", err);
    return NextResponse.json({ error: "VIP update failed." }, { status: 500 });
  }
  // CANCELLATION and BILLING_ISSUE: do NOT revoke here.
  // CANCELLATION means auto-renew is OFF but user still has access until period end.
  // BILLING_ISSUE means payment failed — RevenueCat retries for ~3-7 days.
  // Revoke only on EXPIRATION.

  return NextResponse.json({ ok: true, event_id }, { status: 200 });
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const RC_TIER_MAP: Record<string, number> = {
  monthly_vip: 1,
  annual_vip: 2,
  lifetime_vip: 3,
};

function mapProductIdToTier(productId: string | undefined): number {
  if (!productId) return 1;
  const normalized = productId.toLowerCase();
  for (const [key, tier] of Object.entries(RC_TIER_MAP)) {
    if (normalized.includes(key)) return tier;
  }
  return 1;
}

function isVipGrantingEvent(
  eventType: string,
  isTrialConversion?: boolean,
): boolean {
  const type = (eventType || "").toUpperCase();
  return (
    type === "INITIAL_PURCHASE" ||
    type === "RENEWAL" ||
    type === "UNCANCELLATION" ||
    type === "TRIAL_CONVERTED" ||
    (type === "TRIAL_START" && !!isTrialConversion)
  );
}

/** Events that definitively end the subscription — revoke VIP immediately. */
function isDefinitelyRevokingEvent(eventType: string): boolean {
  const type = (eventType || "").toUpperCase();
  return (
    type === "EXPIRATION" || type === "ENTITLEMENT_REVOKED" // refund or admin revocation
  );
  // NOTE: CANCELLATION means "user turned off auto-renew" — they still have
  // access until period end. BILLING_ISSUE has a grace period. Neither should
  // revoke VIP here. RevenueCat will send EXPIRATION or ENTITLEMENT_REVOKED
  // when access truly ends.
}

async function grantVip(
  userId: string,
  activeSubscriptionId: string,
  expiryTime: Timestamp | null,
  productId?: string,
): Promise<void> {
  const tier = mapProductIdToTier(productId);

  // Use transaction to prevent race conditions when granting VIP.
  // Also validates user document exists to prevent creating orphaned records.
  await adminDb.runTransaction(async (tx) => {
    const userRef = adminDb.collection("users").doc(userId);
    const userSnapshot = await tx.get(userRef);

    // Skip if user document doesn't exist (Firebase account was deleted)
    if (!userSnapshot.exists) {
      console.warn(
        `[RevenueCat Webhook] User ${userId} not found — skipping grantVip.`,
      );
      return;
    }

    const userUpdate: Record<string, any> = {
      isPremium: true,
      activeSubscriptionId,
      subscriptionTier: tier,
      updatedAt: FieldValue.serverTimestamp(),
    };
    if (expiryTime) {
      userUpdate.premiumExpiry = expiryTime;
    }

    tx.set(userRef, userUpdate, { merge: true });
    console.log(
      `[RevenueCat Webhook] Granted VIP to user ${userId} (tier=${tier})`,
    );
  });
}

async function revokeVip(userId: string): Promise<void> {
  await adminDb.collection("users").doc(userId).set(
    {
      isPremium: false,
      premiumExpiry: null,
      activeSubscriptionId: null,
      subscriptionTier: 0,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );
  console.log(`[RevenueCat Webhook] Revoked VIP from user ${userId}`);
}

// ─── Types ─────────────────────────────────────────────────────────────────

interface RevenueCatWebhookPayload {
  event: {
    event_id: string;
    event_type: string;
    app_user_id: string;
    product_id: string;
    entitlement_id?: string;
    entitlement_ids?: string[];
    store: string;
    expiration_at_ms?: number;
    purchase_at_ms?: number;
    period_type?: string;
    is_trial_conversion?: boolean;
    price_in_purchased_currency?: number;
    iso_currency_code?: string;
    transaction_id?: string;
    original_transaction_id?: string;
    auto_renewing?: boolean;
    [key: string]: any;
  };
}
