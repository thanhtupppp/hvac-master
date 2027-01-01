import { NextResponse } from "next/server";
import { adminDb, requireAdmin } from "@/lib/firebase-admin";
import { uploadToR2 } from "@/lib/r2";

function toIsoString(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (
    typeof value === "object" &&
    value !== null &&
    "toDate" in value &&
    typeof (value as { toDate: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

export async function POST(req: Request) {
  try {
    try {
      await requireAdmin(req);
    } catch (authError: unknown) {
      const err = authError as { message?: string; status?: number };
      return NextResponse.json(
        { error: err.message || "Unauthorized access." },
        { status: err.status || 401 }
      );
    }

    const [articlesSnap, brandsSnap] = await Promise.all([
      adminDb.collection("articles").get(),
      adminDb.collection("brands").get(),
    ]);

    const brands = brandsSnap.docs.map((doc) => {
      const data = doc.data() || {};
      return {
        id: doc.id,
        name: typeof data.name === "string" && data.name.trim() ? data.name : doc.id,
      };
    });

    const articles = articlesSnap.docs
      .filter((doc) => {
        const status = doc.data()?.status;
        return !status || status === "active" || status === "published";
      })
      .map((doc) => {
        const data = doc.data() || {};
        return {
          id: doc.id,
          title_vi: typeof data.title_vi === "string" ? data.title_vi : "",
          causes_vi:
            typeof data.causes_vi === "string"
              ? data.causes_vi
              : typeof data.content_vi === "string"
                ? data.content_vi
                : "",
          steps_vi: typeof data.steps_vi === "string" ? data.steps_vi : "",
          notes_vi: typeof data.notes_vi === "string" ? data.notes_vi : "",
          imageUrl: typeof data.imageUrl === "string" ? data.imageUrl : null,
          pdfUrl: typeof data.pdfUrl === "string" ? data.pdfUrl : null,
          videoUrl: typeof data.videoUrl === "string" ? data.videoUrl : null,
          category: typeof data.category === "string" ? data.category : "",
          brand: typeof data.brand === "string" ? data.brand : "",
          isPremium: Boolean(data.isPremium),
          viewCount: typeof data.viewCount === "number" ? data.viewCount : 0,
          translations:
            data.translations && typeof data.translations === "object"
              ? data.translations
              : {},
          createdAt: toIsoString(data.createdAt),
          updatedAt: toIsoString(data.updatedAt),
        };
      });

    const version = Date.now();
    const payload = {
      version,
      updatedAt: new Date(version).toISOString(),
      brands,
      articles,
    };

    const url = await uploadToR2({
      key: "data/catalog.json",
      body: JSON.stringify(payload),
      contentType: "application/json; charset=utf-8",
      cacheControl: "public, max-age=300",
    });

    return NextResponse.json({
      url,
      version,
      articleCount: articles.length,
      brandCount: brands.length,
    });
  } catch (error: unknown) {
    console.error("Error publishing catalog to Cloudflare R2:", error);
    const message =
      error instanceof Error && error.message.includes("Cloudflare R2")
        ? error.message
        : "Xuất catalog.json lên Cloudflare R2 thất bại.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
