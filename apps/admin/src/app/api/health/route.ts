import { NextResponse } from "next/server";

export async function GET() {
  const hasKey = Boolean(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
  const hasProjectId = Boolean(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID);
  const hasR2 = Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_BUCKET_NAME &&
      process.env.R2_PUBLIC_URL,
  );

  let adminStatus = "ok";
  let adminError: string | null = null;
  try {
    const { adminDb } = await import("@/lib/firebase-admin");
    await adminDb.collection("app_config").limit(1).get();
  } catch (err: unknown) {
    adminStatus = "error";
    adminError = err instanceof Error ? err.message : String(err);
  }

  return NextResponse.json({
    ok: adminStatus === "ok",
    env: { hasKey, hasProjectId, hasR2 },
    adminStatus,
    adminError,
  });
}
