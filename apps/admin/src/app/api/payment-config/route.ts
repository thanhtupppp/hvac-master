import { NextResponse } from "next/server";
import { adminDb, requireAdmin } from "@/lib/firebase-admin";
import { uploadToR2 } from "@/lib/r2";

export interface PaymentConfig {
  bankId: string; // Mã ngân hàng VietQR (VD: MB, VCB, TCB, ACB, BIDV, VPB, TPB...)
  bankName: string; // Tên hiển thị (VD: MB Bank)
  accountNumber: string; // Số tài khoản
  accountName: string; // Tên chủ tài khoản (IN HOA KHÔNG DẤU)
  zaloPhone: string; // Số điện thoại Zalo (VD: 0912345678)
  transferPrefix: string; // Tiền tố nội dung CK (mặc định: 1FIX)
  note: string; // Ghi chú hướng dẫn thêm
  updatedAt?: string;
}

const DEFAULT_CONFIG: PaymentConfig = {
  bankId: "",
  bankName: "",
  accountNumber: "",
  accountName: "",
  zaloPhone: "",
  transferPrefix: "1FIX",
  note: "Sau khi chuyển khoản, vui lòng chụp màn hình và gửi qua Zalo để Admin kích hoạt VIP trong 5 phút.",
};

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

    const docSnap = await adminDb.collection("app_config").doc("payment").get();
    const data = docSnap.exists
      ? ({ ...DEFAULT_CONFIG, ...docSnap.data() } as PaymentConfig)
      : DEFAULT_CONFIG;

    return NextResponse.json({ config: data });
  } catch (error: unknown) {
    console.error("GET /api/payment-config error:", error);
    return NextResponse.json(
      { error: "Không thể tải cấu hình thanh toán VietQR." },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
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

    const body = (await req.json()) as Partial<PaymentConfig>;
    const config: PaymentConfig = {
      bankId: (body.bankId || "").trim().toUpperCase(),
      bankName: (body.bankName || "").trim(),
      accountNumber: (body.accountNumber || "").trim().replace(/\s+/g, ""),
      accountName: (body.accountName || "").trim().toUpperCase(),
      zaloPhone: (body.zaloPhone || "").trim().replace(/\s+/g, ""),
      transferPrefix: (body.transferPrefix || "1FIX").trim().toUpperCase(),
      note: (body.note || "").trim(),
      updatedAt: new Date().toISOString(),
    };

    // 1. Lưu lên Firestore app_config/payment
    await adminDb
      .collection("app_config")
      .doc("payment")
      .set(config, { merge: true });

    // 2. Đồng bộ luôn lên Cloudflare R2 cdn.1fix.io.vn/data/payment.json (không cần Firestore read từ client)
    let cdnUrl: string | null = null;
    try {
      cdnUrl = await uploadToR2({
        key: "data/payment.json",
        body: JSON.stringify(config, null, 2),
        contentType: "application/json; charset=utf-8",
        cacheControl: "public, max-age=60",
      });
    } catch (r2Err) {
      console.warn("Payment config R2 sync warning:", r2Err);
    }

    return NextResponse.json({ config, cdnUrl });
  } catch (error: unknown) {
    console.error("POST /api/payment-config error:", error);
    return NextResponse.json(
      { error: "Lưu cấu hình thanh toán VietQR thất bại." },
      { status: 500 },
    );
  }
}
