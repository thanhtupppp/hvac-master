/**
 * Firebase Admin SDK initializer for Cloud Functions.
 *
 * Cloud Functions run in the standard Node.js runtime (not Next.js), so they
 * can't import the Admin SDK from `apps/admin/src/lib/firebase-admin.ts` —
 * that file relies on Next.js env loading (`process.env.NEXT_PUBLIC_*`) and
 * would pull the Next.js path alias system along with it.
 *
 * Cloud Functions automatically provides `FIREBASE_CONFIG` in the runtime, so
 * `initializeApp()` with no arguments picks up the correct project. For
 * local emulator development, set `FIREBASE_AUTH_EMULATOR_HOST` and the
 * function-level Admin SDK usage works without further config.
 */
import { initializeApp, getApps, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";

if (getApps().length === 0) {
  initializeApp({
    credential: applicationDefault(),
  });
}

export const adminDb = getFirestore();
export { getMessaging };