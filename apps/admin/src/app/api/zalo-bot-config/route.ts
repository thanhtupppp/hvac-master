import crypto from "crypto";
import { NextResponse } from "next/server";
import { adminDb, requireAdmin } from "@/lib/firebase-admin";
import {
  DEFAULT_ZALO_BOT_CONFIG,
  getZaloBotConfig,
  registerZaloWebhook,
  sendZaloBotMessage,
  type ZaloBotConfig,
} from "@/lib/zalo-bot";

function maskToken(token: string): string {
  if (!token) return "";
  if (token.length <= 10) return "••••••••";
  return `${token.slice(0, 6)}••••••${token.slice(-4)}`;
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

    const config = await getZaloBotConfig();
    return NextResponse.json({
      config: {
        ...config,
        botToken: "", // Never expose raw token back to browser
        hasBotToken: Boolean(config.botToken),
        botTokenMasked: maskToken(config.botToken),
      },
    });
  } catch (error) {
    console.error("GET /api/zalo-bot-config error:", error);
    return NextResponse.json(
      { error: "Không thể tải cấu hình Zalo Bot." },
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

    const body = (await req.json()) as Partial<ZaloBotConfig>;
    const existing = await getZaloBotConfig();

    const newToken =
      typeof body.botToken === "string" && body.botToken.trim().length > 0
        ? body.botToken.trim()
        : existing.botToken;

    const updated: ZaloBotConfig = {
      enabled:
        typeof body.enabled === "boolean" ? body.enabled : existing.enabled,
      botToken: newToken,
      chatIds:
        typeof body.chatIds === "string"
          ? body.chatIds.trim()
          : existing.chatIds,
      notifyNewUser:
        typeof body.notifyNewUser === "boolean"
          ? body.notifyNewUser
          : DEFAULT_ZALO_BOT_CONFIG.notifyNewUser,
      notifyVipRequest:
        typeof body.notifyVipRequest === "boolean"
          ? body.notifyVipRequest
          : DEFAULT_ZALO_BOT_CONFIG.notifyVipRequest,
      notifyVipGranted:
        typeof body.notifyVipGranted === "boolean"
          ? body.notifyVipGranted
          : DEFAULT_ZALO_BOT_CONFIG.notifyVipGranted,
      updatedAt: new Date().toISOString(),
    };

    await adminDb
      .collection("app_config")
      .doc("zalo_bot")
      .set(updated, { merge: true });

    return NextResponse.json({
      config: {
        ...updated,
        botToken: "",
        hasBotToken: Boolean(updated.botToken),
        botTokenMasked: maskToken(updated.botToken),
      },
    });
  } catch (error) {
    console.error("POST /api/zalo-bot-config error:", error);
    return NextResponse.json(
      { error: "Lưu cấu hình Zalo Bot thất bại." },
      { status: 500 },
    );
  }
}

/**
 * PUT /api/zalo-bot-config — Send a test message OR register Zalo Webhook (`action: "setWebhook"`).
 */
export async function PUT(req: Request) {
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

    const body = (await req.json().catch(() => ({}))) as {
      action?: "test" | "setWebhook";
      botToken?: string;
      chatIds?: string;
    };
    const existing = await getZaloBotConfig();

    const tokenToUse = body.botToken?.trim() || existing.botToken;

    if (body.action === "setWebhook") {
      if (!tokenToUse) {
        return NextResponse.json(
          { error: "Vui lòng nhập Bot Token trước khi đăng ký Webhook." },
          { status: 400 },
        );
      }

      const origin = new URL(req.url).origin;
      const webhookUrl = `${origin}/api/webhooks/zalo-bot`;
      const secretToken =
        existing.webhookSecret || crypto.randomBytes(16).toString("hex");

      const reg = await registerZaloWebhook({
        botToken: tokenToUse,
        webhookUrl,
        secretToken,
      });

      if (!reg.ok) {
        return NextResponse.json(
          { error: reg.error || "Đăng ký Webhook Zalo thất bại." },
          { status: 400 },
        );
      }

      await adminDb.collection("app_config").doc("zalo_bot").set(
        {
          botToken: tokenToUse,
          webhookSecret: secretToken,
          webhookUrl,
          updatedAt: new Date().toISOString(),
        },
        { merge: true },
      );

      return NextResponse.json({
        success: true,
        webhookUrl,
      });
    }

    const chatIdsToUse = body.chatIds?.trim() || existing.chatIds;

    if (!tokenToUse || !chatIdsToUse) {
      return NextResponse.json(
        { error: "Vui lòng nhập Bot Token và Chat ID trước khi test." },
        { status: 400 },
      );
    }

    const nowText = new Date().toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
    });
    const result = await sendZaloBotMessage({
      botToken: tokenToUse,
      chatIds: chatIdsToUse,
      text: `✅ [1Fix Admin] Kết nối Bot Zalo thành công!\n🕒 Thời gian: ${nowText}\nHệ thống sẽ tự động báo tin khi có người dùng mới và yêu cầu nâng cấp VIP.`,
    });

    if (!result.ok) {
      return NextResponse.json(
        { error: result.error || "Gửi tin nhắn thử thất bại." },
        { status: 400 },
      );
    }

    return NextResponse.json({
      success: true,
      sentCount: result.sentCount,
    });
  } catch (error) {
    console.error("PUT /api/zalo-bot-config error:", error);
    return NextResponse.json(
      { error: "Không thể gửi tin nhắn thử tới Bot Zalo." },
      { status: 500 },
    );
  }
}

/**
 * PATCH /api/zalo-bot-config — Auto-detect Chat ID(s) via Zalo Bot Platform POST /getUpdates.
 */
export async function PATCH(req: Request) {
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

    const body = (await req.json().catch(() => ({}))) as { botToken?: string };
    const existing = await getZaloBotConfig();
    const tokenToUse = body.botToken?.trim() || existing.botToken;

    if (!tokenToUse) {
      return NextResponse.json(
        { error: "Vui lòng nhập Bot Token trước khi dò Chat ID." },
        { status: 400 },
      );
    }

    const endpoint = `https://bot-api.zapps.me/bot${encodeURIComponent(tokenToUse)}/getUpdates`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timeout: "15" }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      const desc = String(data?.description || data?.message || "");
      const isTimeout =
        res.status === 408 || desc.toLowerCase().includes("timeout");
      return NextResponse.json(
        {
          error: isTimeout
            ? "Chưa nhận được tin nhắn mới trong 15 giây (Request timeout). Mẹo nhanh hơn: bấm 'Bật duyệt VIP qua Zalo' trước, rồi mở Zalo nhắn '/id' cho Bot — Bot sẽ tự nhắn lại đúng Chat ID của bạn!"
            : desc || `Zalo Bot API trả về HTTP ${res.status}`,
        },
        { status: 400 },
      );
    }

    // Zalo Bot getUpdates can return a single object in `result` or an array
    const found = new Map<string, string>();
    const items = Array.isArray(data?.result)
      ? data.result
      : data?.result
        ? [data.result]
        : [];

    for (const item of items) {
      const msg = item?.message ?? item;
      const chatId = msg?.chat?.id ?? msg?.from?.id;
      const displayName =
        msg?.from?.display_name ?? msg?.from?.name ?? msg?.chat?.title ?? "";
      if (chatId) {
        found.set(String(chatId), String(displayName));
      }
    }

    if (found.size === 0) {
      return NextResponse.json(
        {
          error:
            "Chưa thấy tin nhắn mới nào gửi tới Bot. Hãy mở Zalo nhắn cho Bot 1 tin (VD: hi) rồi bấm Tự dò lại ngay nhé!",
        },
        { status: 404 },
      );
    }

    const chats = Array.from(found.entries()).map(([id, name]) => ({
      id,
      name,
    }));

    return NextResponse.json({
      chats,
      chatIds: chats.map((c) => c.id).join(", "),
    });
  } catch (error) {
    console.error("PATCH /api/zalo-bot-config error:", error);
    return NextResponse.json(
      { error: "Không thể gọi Zalo Bot getUpdates." },
      { status: 500 },
    );
  }
}
