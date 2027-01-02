import { NextResponse } from "next/server";
import { adminDb, requireAdmin } from "@/lib/firebase-admin";

function toIso(val: unknown): string | null {
  if (!val) return null;
  if (typeof val === "string") return val;
  if (val instanceof Date) return val.toISOString();
  if (
    typeof val === "object" &&
    "toDate" in val &&
    typeof (val as { toDate: () => Date }).toDate === "function"
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  const rec = val as { _seconds?: number; seconds?: number };
  const secs = rec._seconds ?? rec.seconds;
  if (typeof secs === "number") return new Date(secs * 1000).toISOString();
  return null;
}

export async function GET(req: Request) {
  try {
    try {
      await requireAdmin(req);
    } catch (authError: unknown) {
      const err = authError as { message?: string; status?: number };
      return NextResponse.json(
        { error: err.message || "Unauthorized access." },
        { status: err.status || 401 },
      );
    }

    const url = new URL(req.url);
    const typeFilter = url.searchParams.get("type") || "all";
    const limitParam = parseInt(url.searchParams.get("limit") || "100", 10);
    const limit = Math.min(Math.max(limitParam, 1), 200);

    const snap = await adminDb
      .collection("activity_logs")
      .orderBy("createdAt", "desc")
      .limit(limit)
      .get();

    let logs = snap.docs.map((doc) => {
      const data = doc.data();
      return {
        id: doc.id,
        type: (data.type as string) || "system",
        title: (data.title as string) || "",
        description: (data.description as string) || "",
        actor: (data.actor as string) || "system",
        targetUid: (data.targetUid as string) || null,
        targetEmail: (data.targetEmail as string) || null,
        source: (data.source as string) || "system",
        createdAt: toIso(data.createdAt),
      };
    });

    if (typeFilter !== "all") {
      logs = logs.filter((l) => l.type === typeFilter);
    }

    return NextResponse.json({ logs, total: logs.length });
  } catch (error) {
    console.error("GET /api/activity error:", error);
    return NextResponse.json(
      { error: "Không thể tải lịch sử hoạt động." },
      { status: 500 },
    );
  }
}
