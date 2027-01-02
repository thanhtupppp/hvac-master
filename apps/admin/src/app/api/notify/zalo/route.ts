import { NextResponse } from "next/server";
import { adminAuth } from "@/lib/firebase-admin";
import { getZaloBotConfig, sendZaloBotMessage } from "@/lib/zalo-bot";
import { logActivity, recordManualPayment } from "@/lib/activity-log";

const ALLOWED_ORIGINS = new Set([
  "https://1fix.io.vn",
  "https://www.1fix.io.vn",
  "https://admin.1fix.io.vn",
  "http://localhost:3000",
  "http://localhost:5000",
]);

function corsHeaders(req: Request): HeadersInit {
  const origin = req.headers.get("origin") || "";
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : "https://1fix.io.vn";
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

interface NotifyPayload {
  event?: "new_user" | "vip_request";
  platform?: string;
  planName?: string;
  amountVnd?: number;
  durationDays?: number;
  transferContent?: string;
}

function formatVnd(amount?: number): string {
  if (!amount || !Number.isFinite(amount)) return "—";
  return new Intl.NumberFormat("vi-VN").format(amount) + " đ";
}

export async function POST(req: Request) {
  const headers = corsHeaders(req);

  try {
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";

    if (!idToken) {
      return NextResponse.json(
        { error: "Missing authorization token." },
        { status: 401, headers },
      );
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const body = (await req.json().catch(() => ({}))) as NotifyPayload;
    const event = body.event;

    if (event !== "new_user" && event !== "vip_request") {
      return NextResponse.json(
        { error: "Invalid event type." },
        { status: 400, headers },
      );
    }

    const config = await getZaloBotConfig();
    if (!config.enabled) {
      return NextResponse.json({ ok: true, skipped: true }, { headers });
    }

    const nowText = new Date().toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
    });
    const email = decoded.email || "(Chưa có email)";
    const name = decoded.name || email.split("@")[0] || "Người dùng 1Fix";
    const platform = (body.platform || "App").slice(0, 30);

    if (event === "new_user") {
      await logActivity({
        type: "new_user",
        title: `Người dùng mới: ${name}`,
        description: `Email: ${email} • Nền tảng: ${platform}`,
        actor: email,
        targetUid: decoded.uid,
        targetEmail: email,
        source: platform.toLowerCase().includes("web") ? "app_web" : "app_android",
      });

      if (!config.notifyNewUser) {
        return NextResponse.json({ ok: true, skipped: true }, { headers });
      }

      const text = [
        "🆕 NGƯỜI DÙNG MỚI — 1FIX",
        `👤 Tên: ${name}`,
        `📧 Email: ${email}`,
        `📱 Nền tảng: ${platform}`,
        `🆔 UID: ${decoded.uid}`,
        `🕒 Lúc: ${nowText}`,
      ].join("\n");

      const result = await sendZaloBotMessage({ text });
      return NextResponse.json(result, { headers });
    }

    // event === "vip_request"
    const planName = (body.planName || "Gói VIP").slice(0, 80);
    const transferContent = (body.transferContent || "—").slice(0, 120);
    const days =
      body.durationDays && Number.isFinite(body.durationDays) && body.durationDays > 0
        ? Math.round(body.durationDays)
        : 30;
    const approveTarget = decoded.email || decoded.uid;

    await Promise.all([
      recordManualPayment({
        userId: decoded.uid,
        userEmail: email,
        orderId: transferContent,
        productId: planName,
        status: "pending",
        amount: Number(body.amountVnd) || 0,
        durationDays: days,
        source: "vietqr_request",
        note: `Yêu cầu từ ${platform} (${days} ngày)`,
      }),
      logActivity({
        type: "vip_request",
        title: `Yêu cầu nâng cấp VIP: ${planName}`,
        description: `${email} • ${formatVnd(body.amountVnd)} • CK: ${transferContent}`,
        actor: email,
        targetUid: decoded.uid,
        targetEmail: email,
        source: platform.toLowerCase().includes("web") ? "app_web" : "app_android",
        metadata: { planName, amountVnd: body.amountVnd, days, transferContent },
      }),
    ]);

    if (!config.notifyVipRequest) {
      return NextResponse.json({ ok: true, skipped: true }, { headers });
    }

    const text = [
      "💳 YÊU CẦU NÂNG CẤP VIP — 1FIX",
      `👤 Khách: ${name}`,
      `📧 Email: ${email}`,
      `📦 Gói: ${planName}`,
      `💰 Số tiền: ${formatVnd(body.amountVnd)}`,
      `📝 Nội dung CK: ${transferContent}`,
      `📱 Nền tảng: ${platform}`,
      `🕒 Lúc: ${nowText}`,
      "",
      "👉 Gửi lại lệnh dưới để duyệt VIP ngay:",
      `/vip ${approveTarget} ${days >= 3650 ? "trondoi" : days}`,
    ].join("\n");

    const result = await sendZaloBotMessage({ text });
    return NextResponse.json(result, { headers });
  } catch (error) {
    console.error("POST /api/notify/zalo error:", error);
    return NextResponse.json(
      { error: "Không thể gửi thông báo Zalo." },
      { status: 500, headers },
    );
  }
}
