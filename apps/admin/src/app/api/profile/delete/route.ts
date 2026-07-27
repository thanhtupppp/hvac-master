import { NextResponse } from "next/server";
import { adminAuth, adminDb } from "@/lib/firebase-admin";

/**
 * POST /api/profile/delete — Delete a user account and all associated data.
 *
 * Flow:
 *  1. Verify the user's ID token (checkRevoked: true).
 *  2. Confirm the token UID matches the requested uid (prevent cross-user deletion).
 *  3. Confirm the Firebase Auth identity still exists before destructive writes.
 *  4. Delete nested profile data and top-level user-owned records in parallel.
 *  5. Delete the user document.
 *  6. Delete the Firebase Auth account.
 *
 * The endpoint accepts a verified, non-revoked Firebase ID token. A stricter
 * maximum `auth_time` can be added if policy requires recent reauthentication
 * immediately before destructive account operations.
 */
export async function POST(req: Request) {
  // ── 1. Parse body ─────────────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || !("uid" in body)) {
    return NextResponse.json(
      { error: "Missing required field: uid." },
      { status: 400 },
    );
  }
  const { uid } = body as { uid: string };

  if (typeof uid !== "string" || uid.trim().length === 0) {
    return NextResponse.json(
      { error: "uid must be a non-empty string." },
      { status: 400 },
    );
  }

  // ── 2. Verify ID token ───────────────────────────────────────────────────
  const authHeader = req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return NextResponse.json(
      { error: "Authorization header with Bearer token required." },
      { status: 401 },
    );
  }

  const idToken = authHeader.slice(7);
  let decodedTokenUid: string;
  try {
    const decoded = await adminAuth.verifyIdToken(idToken, true); // checkRevoked
    decodedTokenUid = decoded.uid;
  } catch (err: unknown) {
    console.error(
      "[Profile/Delete] Token verification failed:",
      getErrorMessage(err),
    );
    return NextResponse.json(
      { error: "Invalid or revoked token." },
      { status: 401 },
    );
  }

  // ── 3. Prevent cross-user deletion ────────────────────────────────────────
  if (decodedTokenUid !== uid) {
    console.warn(
      `[Profile/Delete] UID mismatch: token.uid=${decodedTokenUid} body.uid=${uid}`,
    );
    return NextResponse.json(
      { error: "Forbidden: token UID does not match requested uid." },
      { status: 403 },
    );
  }

  // ── 4. Confirm the Auth identity exists ──────────────────────────────────
  try {
    await adminAuth.getUser(uid);
  } catch (err: unknown) {
    const errorCode = getErrorCode(err);
    const errorMessage = getErrorMessage(err);
    if (errorCode === "auth/user-not-found") {
      console.warn(`[Profile/Delete] Auth account already absent for uid=${uid}`);
    } else {
      console.error(
        `[Profile/Delete] Failed to verify Auth identity for uid=${uid}:`,
        errorMessage,
      );
      return NextResponse.json(
        { error: "Failed to verify authentication account." },
        { status: 500 },
      );
    }
  }

  const userDoc = adminDb.collection("users").doc(uid);
  try {
    const userSnapshot = await userDoc.get();
    if (!userSnapshot.exists) {
      console.warn(`[Profile/Delete] User document already absent for uid=${uid}`);
    }
  } catch (err) {
    console.error(`[Profile/Delete] Failed to read user doc for uid=${uid}:`, err);
    return NextResponse.json(
      { error: "Failed to verify user document." },
      { status: 500 },
    );
  }

  // ── 5. Delete all user-owned Firestore data ───────────────────────────────
  // The app currently stores bookmarks below users/{uid}; the top-level
  // queries also cover legacy/future schemas that identify owners by userId.
  try {
    await Promise.all([
      deleteSubcollections(userDoc),
      deleteOwnedDocuments("bookmarks", uid),
      deleteOwnedDocuments("history", uid),
      deleteOwnedDocuments("search_queries", uid),
    ]);
  } catch (err) {
    console.error(
      `[Profile/Delete] Failed to delete Firestore data for uid=${uid}:`,
      err,
    );
    return NextResponse.json(
      { error: "Failed to delete user data. Please try again." },
      { status: 500 },
    );
  }

  // ── 6. Delete user document ───────────────────────────────────────────────
  try {
    await userDoc.delete();
  } catch (err: unknown) {
    // Document may not exist (e.g. already deleted or never created).
    // Log but do not fail — proceed to Auth deletion.
    if (getErrorCode(err) !== "not-found") {
      console.error(
        `[Profile/Delete] Failed to delete user doc for uid=${uid}:`,
        err,
      );
      return NextResponse.json(
        { error: "Failed to delete user document." },
        { status: 500 },
      );
    }
    console.warn(`[Profile/Delete] User doc already absent for uid=${uid}`);
  }

  // ── 7. Delete Firebase Auth account ──────────────────────────────────────
  try {
    await adminAuth.deleteUser(uid);
  } catch (err: unknown) {
    if (getErrorCode(err) === "auth/user-not-found") {
      console.warn(
        `[Profile/Delete] Auth account already absent for uid=${uid}`,
      );
    } else {
      console.error(
        `[Profile/Delete] Failed to delete Auth account for uid=${uid}:`,
        err,
      );
      return NextResponse.json(
        { error: "Failed to delete auth account. User data has been removed." },
        { status: 500 },
      );
    }
  }

  console.log(`[Profile/Delete] Account deleted: uid=${uid}`);
  return NextResponse.json({ ok: true, uid });
}

// ── Helpers ─────────────────────────────────────────────────────────────────

function getErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return undefined;
  }
  return typeof error.code === "string" ? error.code : undefined;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Unknown error";
}

/**
 * Deletes top-level documents owned by the user in bounded batches. Each query
 * is independent, so the caller runs the collection purges in parallel.
 */
async function deleteOwnedDocuments(
  collectionName: "bookmarks" | "history" | "search_queries",
  uid: string,
): Promise<void> {
  const query = adminDb
    .collection(collectionName)
    .where("userId", "==", uid)
    .limit(500);

  while (true) {
    const snapshot = await query.get();
    if (snapshot.empty) return;

    const batch = adminDb.batch();
    snapshot.docs.forEach((doc) => batch.delete(doc.ref));
    await batch.commit();
  }
}

/**
 * Recursively deletes all documents in every subcollection under the given
 * document reference using batched writes (500 docs per batch, Firestore limit).
 * Stops on errors after the first batch commit failure per subcollection.
 */
async function deleteSubcollections(
  userDoc: FirebaseFirestore.DocumentReference,
): Promise<void> {
  // Fetch all top-level subcollections for this user document.
  // listCollections returns CollectionReference[] for direct children.
  const collections = await userDoc.listCollections();
  await Promise.all(collections.map((col) => deleteCollectionRecursively(col)));
}

/**
 * Deletes all documents in a collection using batched writes.
 * Only re-throws unexpected errors; empty collections are a no-op.
 */
async function deleteCollectionRecursively(
  col: FirebaseFirestore.CollectionReference,
): Promise<void> {
  try {
    while (true) {
      const batch = adminDb.batch();
      const snapshot = await col.limit(500).get();

      if (snapshot.size === 0) break;

      snapshot.docs.forEach((doc) => {
        batch.delete(doc.ref);
      });

      await batch.commit();
    }
  } catch (err: unknown) {
    // Firestore error codes: permission-denied, unavailable, etc.
    // Let the top-level handler decide whether to abort the whole deletion.
    console.error(
      `[Profile/Delete] Batch delete failed for collection ${col.path}:`,
      getErrorMessage(err),
    );
    throw err;
  }
}
