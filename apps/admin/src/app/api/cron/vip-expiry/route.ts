import { NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { setPremiumClaim } from "@/lib/custom-claims";
import { FieldValue, Timestamp } from "firebase-admin/firestore";

/**
 * GET /api/cron/vip-expiry
 *
 * Vercel Cron: runs daily to revoke expired VIP subscriptions.
 * Configure in vercel.json:
 *   { "crons": [{ "path": "/api/cron/vip-expiry", "schedule": "0 6 * * *" }] }
 *
 * Also registers itself in Firestore for auditability.
 *
 * Falls back to admin-key header auth in dev/test environments where cron is not configured.
 */

// Only allow cron requests (Vercel sets this header) or admin secret in dev
function isAuthorized(req: Request): boolean {
  const vercelHeader = req.headers.get("x-vercel-signature");
  const cronHeader = req.headers.get("x-cron-auth");
  const adminKey = process.env.CRON_SECRET_KEY;

  if (vercelHeader) return true;
  if (cronHeader && adminKey && cronHeader === adminKey) return true;
  // In development without auth headers, allow but log
  if (process.env.NODE_ENV === "development") return true;
  return false;
}

export async function GET(req: Request) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = Timestamp.now();

  try {
    // Find all active VIP users whose expiry time has passed
    const expiredSnap = await adminDb
      .collection("users")
      .where("isPremium", "==", true)
      .get();

    const batch = adminDb.batch();
    const nowMillis = Date.now();
    let revokedCount = 0;
    const revokedUids: string[] = [];

    for (const doc of expiredSnap.docs) {
      const data = doc.data();
      const expiry = data.premiumExpiry;

      if (!expiry) continue;

      const expiryDate =
        expiry.toDate?.() ||
        (typeof expiry === "string" ? new Date(expiry) : null);

      if (!expiryDate || expiryDate.getTime() > nowMillis) continue;

      batch.update(doc.ref, {
        isPremium: false,
        premiumExpiry: null,
        updatedAt: FieldValue.serverTimestamp(),
        // Note: keep activeSubscriptionId for audit
      });

      revokedUids.push(doc.id);
      revokedCount++;
    }

    if (revokedCount > 0) {
      await batch.commit();
    }

    // Mirror each revoke into the user's custom claim so the Firestore rule
    // fast-path (request.auth.token.isPremium) blocks premium article reads
    // immediately. Failures are logged but do not block audit. The user's
    // existing token still embeds the old claim until expiry or a forced
    // getIdToken(true) on the client; the rule's fallback path (which reads
    // the user doc, now isPremium: false) closes the gap.
    let claimCleared = 0;
    let claimFailed = 0;
    for (const uid of revokedUids) {
      try {
        const userRecord = await adminAuth.getUser(uid);
        const existing = userRecord.customClaims ?? {};
        if ((existing as Record<string, unknown>).isPremium === true) {
          await setPremiumClaim(uid, false);
          claimCleared += 1;
        }
      } catch (err) {
        const code = (err as { code?: string })?.code;
        if (code !== "auth/user-not-found") {
          claimFailed += 1;
          console.error(
            `[VIP Expiry Cron] claim clear failed for uid=${uid}:`,
            err,
          );
        }
      }
    }

    // Log cron run for audit trail
    await adminDb.collection("cron_runs").add({
      job: "vip_expiry",
      revokedCount,
      claimCleared,
      claimFailed,
      runAt: FieldValue.serverTimestamp(),
      success: true,
    });

    console.log(
      `[VIP Expiry Cron] Revoked ${revokedCount} expired VIPs (claim cleared=${claimCleared}, failed=${claimFailed}).`,
    );
    return NextResponse.json({
      ok: true,
      revokedCount,
      claimCleared,
      claimFailed,
      runAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error("[VIP Expiry Cron] Error:", err);

    // Log failed run
    try {
      await adminDb.collection("cron_runs").add({
        job: "vip_expiry",
        runAt: FieldValue.serverTimestamp(),
        success: false,
        error: String(err),
      });
    } catch {}

    return NextResponse.json({ error: "Cron job failed." }, { status: 500 });
  }
}
