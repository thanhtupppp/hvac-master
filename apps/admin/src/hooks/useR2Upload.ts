import { useState } from "react";
import { auth } from "@/lib/firebase";

const R2_LIMITS = {
  image: 10 * 1024 * 1024,
  pdf: 25 * 1024 * 1024,
  video: 50 * 1024 * 1024,
};

export function useR2Upload() {
  const [isUploading, setIsUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const uploadFile = async (
    file: File,
    type: "image" | "pdf" | "video"
  ): Promise<string> => {
    setIsUploading(true);
    setError(null);

    try {
      const limit = R2_LIMITS[type];
      if (file.size > limit) {
        throw new Error(
          `Dung lượng file vượt quá giới hạn cho phép (Tối đa: ${limit / (1024 * 1024)}MB).`
        );
      }

      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error("Vui lòng đăng nhập để thực hiện tải tệp.");
      }

      const formData = new FormData();
      formData.append("file", file);
      formData.append("type", type);

      const res = await fetch("/api/upload-r2", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        body: formData,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Tải tệp lên Cloudflare R2 thất bại.");
      }

      if (!data.url) {
        throw new Error("Máy chủ không trả về đường dẫn tệp.");
      }

      return data.url as string;
    } catch (err: unknown) {
      const errMsg =
        err instanceof Error
          ? err.message
          : "Lỗi không xác định trong quá trình tải tệp.";
      console.error("Error in useR2Upload hook:", err);
      setError(errMsg);
      throw new Error(errMsg);
    } finally {
      setIsUploading(false);
    }
  };

  return { isUploading, error, uploadFile };
}
