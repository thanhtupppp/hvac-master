import { auth } from "@/lib/firebase";

export interface PublishCatalogResult {
  url: string;
  version: number;
  articleCount: number;
  brandCount: number;
}

export async function publishCatalogToCdn(): Promise<PublishCatalogResult> {
  const idToken = await auth.currentUser?.getIdToken();
  if (!idToken) {
    throw new Error("Vui lòng đăng nhập để đồng bộ CDN.");
  }

  const res = await fetch("/api/publish-catalog", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || "Đồng bộ catalog.json lên CDN thất bại.");
  }

  return data as PublishCatalogResult;
}
