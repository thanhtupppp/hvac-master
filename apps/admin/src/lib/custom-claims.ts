/**
 * Custom-claim helpers for VIP and admin entitlements.
 *
 * Custom claims are embedded in the user's Firebase ID token (JWT). They are
 * the fastest way for Firestore rules and downstream services to authorize
 * a user without an extra Firestore read. The catch: claims are cached on
 * the client for the lifetime of the token (up to 1 hour). After we set a
 * claim here, the mobile client must call `user.getIdToken(true)` (force
 * refresh) — or sign out and back in — before the new claim is visible to
 * the next request. See `apps/mobile/lib/providers/user_provider.dart` for
 * the post-purchase refresh flow.
 *
 * Idempotency:
 *   `setCustomUserClaims` always overwrites the full claims object. We
 *   intentionally merge with the existing claims (e.g. `admin`) so callers
 *   don't have to know about unrelated claim keys.
 */
import { adminAuth } from "@/lib/firebase-admin";

/**
 * Custom-claim shape this app understands. Any other claim keys (e.g.
 * `admin`) are preserved across mutations.
 */
export interface AppCustomClaims {
  isPremium?: boolean;
  tier?: number;
  admin?: boolean;
  [key: string]: unknown;
}

async function getExistingClaims(uid: string): Promise<Record<string, unknown>> {
  try {
    const userRecord = await adminAuth.getUser(uid);
    return userRecord.customClaims ?? {};
  } catch (err: unknown) {
    console.warn(
      `[custom-claims] failed to read existing claims for uid=${uid}; defaulting to {}`,
      err,
    );
    return {};
  }
}

/**
 * Grant or refresh the `isPremium` claim on a user. Other claim keys
 * (e.g. `admin`) are preserved.
 *
 * @param uid          - Firebase Auth user ID.
 * @param value        - Whether to grant (true) or revoke (false) isPremium.
 * @param tier         - Optional tier level to embed alongside isPremium.
 *                       Omit or pass undefined to leave the existing tier unchanged.
 *                       Pass 0 to explicitly clear the tier (e.g. on cancellation).
 *
 * Intended call sites:
 *   - Subscription webhook (granted / renewed / recovered / upgraded / downgraded)
 *   - One-time "lifetime unlock" webhook
 *   - Admin PATCH /api/users override path
 */
export async function setPremiumClaim(
  uid: string,
  value: boolean,
  tier?: number,
): Promise<void> {
  const existing = await getExistingClaims(uid);
  const merged: Record<string, unknown> = { ...existing, isPremium: value };
  if (!value) {
    // When VIP is revoked, drop stale keys so the JWT stays clean.
    delete merged.isPremium;
    delete merged.tier;
  } else if (tier !== undefined) {
    merged.tier = tier;
  }
  await adminAuth.setCustomUserClaims(uid, merged);
  console.info(
    `[custom-claims] uid=${uid} isPremium=${value} tier=${tier ?? existing.tier ?? "unchanged"} (merged keys: ${Object.keys(merged).join(",")})`,
  );
}

/**
 * Grant or revoke the `admin` claim. The admin app today uses an
 * `admins/{uid}` collection for role checks; this helper is a one-off
 * for operators who prefer the JWT-claim pattern (faster rule checks).
 * Other claim keys are preserved.
 */
export async function setAdminClaim(uid: string, value: boolean): Promise<void> {
  const existing = await getExistingClaims(uid);
  const merged: Record<string, unknown> = { ...existing, admin: value };
  if (!value) {
    delete merged.admin;
  }
  await adminAuth.setCustomUserClaims(uid, merged);
  console.info(
    `[custom-claims] uid=${uid} admin=${value} (merged keys: ${Object.keys(merged).join(",")})`,
  );
}
