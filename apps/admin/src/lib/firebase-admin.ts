import {
  initializeApp,
  getApps,
  cert,
  type AppOptions,
} from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

function getErrorProperty(error: unknown, key: "code" | "message") {
  if (typeof error !== "object" || error === null || !(key in error)) {
    return undefined;
  }
  const record = error as Record<string, unknown>;
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

const serviceAccountKey = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
let appOptions: AppOptions = {};

if (serviceAccountKey) {
  try {
    const raw = serviceAccountKey.trim();
    const jsonText = raw.startsWith("{")
      ? raw
      : Buffer.from(raw, "base64").toString("utf-8");
    const serviceAccount = JSON.parse(jsonText);
    if (typeof serviceAccount.private_key === "string") {
      serviceAccount.private_key = serviceAccount.private_key.replace(
        /\\n/g,
        "\n",
      );
    }
    appOptions = {
      credential: cert(serviceAccount),
      projectId: serviceAccount.project_id,
    };
  } catch (parseError) {
    console.error(
      "Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY JSON:",
      parseError,
    );
  }
} else {
  const fallbackProjectId =
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
    process.env.GOOGLE_CLOUD_PROJECT;
  if (fallbackProjectId) {
    appOptions = {
      projectId: fallbackProjectId,
    };
  }
}

if (getApps().length === 0) {
  initializeApp(appOptions);
}

const adminAuth = getAuth();
export { adminAuth };
export const adminDb = getFirestore();
export { initializeApp, getApps, cert };

/**
 * One-off admin claim helper (operator runbook).
 *
 * The admin app currently authorizes staff via the `admins/{uid}` collection
 * (see `requireAdmin` below). For environments where the JWT-claim pattern is
 * preferred (faster rule checks, no per-request Firestore read), an operator
 * can grant a staff member the `admin` custom claim with a single command:
 *
 *   node -e "
 *     const a = require('firebase-admin');
 *     a.initializeApp();
 *     a.auth().setCustomUserClaims('<uid>', { admin: true })
 *       .then(() => { console.log('done'); process.exit(0); });
 *   "
 *
 * Tier (subscription level) can be set alongside isPremium:
 *   node -e "
 *     const a = require('firebase-admin');
 *     a.initializeApp();
 *     a.auth().setCustomUserClaims('<uid>', { isPremium: true, tier: 2 })
 *       .then(() => { console.log('done'); process.exit(0); });
 *   "
 *
 * The `isAdmin()` rule helper accepts BOTH the custom claim AND the
 * `admins/{uid}` document — so a partial migration (some staff on claim,
 * others on the collection) is safe. The `setAdminClaim` helper in
 * `lib/custom-claims.ts` does the same from application code if you wire
 * an admin-management UI.
 *
 * Token refresh:
 *   After granting the claim, the staff member must sign out and back in
 *   (or call `firebase.auth().currentUser.getIdToken(true)`) before the
 *   new claim is visible to Firestore rules.
 */

/**
 * Verifies the Request authorization header and validates that the user is an active Admin.
 * Returns the validated UID if successful, or throws an error with a specific status code (e.g. 401, 403).
 */
export async function requireAdmin(req: Request): Promise<string> {
  let idToken: string | null = null;

  // 1. Prefer HttpOnly cookie set by /api/admin/session (set on login)
  const cookieHeader = req.headers.get("cookie") || "";
  const cookieMatch = /(?:^|;\s*)__AdminSession=([^;]+)/.exec(cookieHeader);
  if (cookieMatch) {
    idToken = decodeURIComponent(cookieMatch[1]);
  }

  // 2. Fallback to Authorization: Bearer <idToken>
  if (!idToken) {
    const authHeader = req.headers.get("Authorization");
    if (authHeader && authHeader.startsWith("Bearer ")) {
      idToken = authHeader.substring(7);
    }
  }

  if (!idToken) {
    const error = Object.assign(
      new Error("Authentication token required."),
      { status: 401 },
    );
    throw error;
  }

  let userUid: string;

  try {
    const decodedToken = await adminAuth.verifyIdToken(idToken);
    userUid = decodedToken.uid;
  } catch (err: unknown) {
    console.error("Firebase ID Token verification failed:", {
      code: getErrorProperty(err, "code"),
      message: getErrorProperty(err, "message"),
    });
    const error = Object.assign(
      new Error("Invalid or expired session token."),
      { status: 401 },
    );
    throw error;
  }

  let isAdminActive = false;

  // 1. Try resolving admin status using high-performance Admin SDK if service account is present
  if (serviceAccountKey) {
    try {
      const adminDoc = await adminDb.doc(`admins/${userUid}`).get();
      if (adminDoc.exists) {
        const adminData = adminDoc.data();
        if (adminData && adminData.status !== "disabled") {
          isAdminActive = true;
        }
      }
    } catch (dbError) {
      console.error("Firestore Admin SDK read failed:", dbError);
    }
  }

  // 2. Fallback to Firestore REST API using user's ID token if Admin SDK is unconfigured/credentials missing
  if (!isAdminActive) {
    const projectId =
      process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
      process.env.GOOGLE_CLOUD_PROJECT;
    if (projectId) {
      try {
        console.log(
          `Admin status check via Firestore REST fallback for UID: ${userUid}`,
        );
        const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/admins/${userUid}`;
        const res = await fetch(url, {
          headers: {
            Authorization: `Bearer ${idToken}`,
          },
        });

        if (res.ok) {
          const docData = await res.json();
          // Status check: active status is stored under fields.status.stringValue
          const statusField = docData.fields?.status?.stringValue;
          if (statusField !== "disabled") {
            isAdminActive = true;
          }
        } else {
          console.warn(
            `Firestore REST API fallback check returned status: ${res.status}`,
          );
        }
      } catch (fetchError) {
        console.error("Firestore REST API fallback check failed:", fetchError);
      }
    }
  }

  if (!isAdminActive) {
    const error = Object.assign(
      new Error("Forbidden. Admin access required."),
      { status: 403 },
    );
    throw error;
  }

  return userUid;
}
