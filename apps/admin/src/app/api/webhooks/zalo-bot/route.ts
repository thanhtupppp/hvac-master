import { NextResponse } from "next/server";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { setPremiumClaim } from "@/lib/custom-claims";
import {
  getZaloBotConfig,
  parseChatIds,
  sendZaloBotMessage,
} from "@/lib/zalo-bot";

interface ResolvedUser {
  uid: string;
  email: string;
  displayName: string;
  isPremium: boolean;
  premiumExpiry?: Date | null;
}

async function resolveUser(identifier: string): Promise<ResolvedUser | null> {
  const target = identifier.trim();
  if (!target) return null;

  // 1. Lookup by email (case-insensitive via Auth + Firestore)
  if (target.includes("@")) {
    const lowerEmail = target.toLowerCase();
    try {
      const authUser = await adminAuth.getUserByEmail(lowerEmail);
      const snap = await adminDb.collection("users").doc(authUser.uid).get();
      const data = snap.data() || {};
      return {
        uid: authUser.uid,
        email: authUser.email || lowerEmail,
        displayName:
          (data.displayName as string) || authUser.displayName || "—",
        isPremium: Boolean(data.isPremium),
        premiumExpiry: data.premiumExpiry?.toDate?.() ?? null,
      };
    } catch {
      // Fallback: query Firestore users collection directly
      const q = await adminDb
        .collection("users")
        .where("email", "==", lowerEmail)
        .limit(1)
        .get();
      if (!q.empty) {
        const doc = q.docs[0];
        const data = doc.data();
        return {
          uid: doc.id,
          email: (data.email as string) || lowerEmail,
          displayName: (data.displayName as string) || "—",
          isPremium: Boolean(data.isPremium),
          premiumExpiry: data.premiumExpiry?.toDate?.() ?? null,
        };
      }
      return null;
    }
  }

  // 2. Lookup by UID
  const docSnap = await adminDb.collection("users").doc(target).get();
  if (docSnap.exists) {
    const data = docSnap.data() || {};
    return {
      uid: docSnap.id,
      email: (data.email as string) || "—",
      displayName: (data.displayName as string) || "—",
      isPremium: Boolean(data.isPremium),
      premiumExpiry: data.premiumExpiry?.toDate?.() ?? null,
    };
  }

  try {
    const authUser = await adminAuth.getUser(target);
    return {
      uid: authUser.uid,
      email: authUser.email || "—",
      displayName: authUser.displayName || "—",
      isPremium: false,
      premiumExpiry: null,
    };
  } catch {
    return null;
  }
}

function formatViDate(date?: Date | null): string {
  if (!date) return "—";
  return date.toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
}

function parseDaysArg(arg?: string): number {
  if (!arg) return 30;
  const normalized = arg.trim().toLowerCase();
  if (
    normalized === "trondoi" ||
    normalized === "lifetime" ||
    normalized === "vv"
  ) {
    return 3650;
  }
  const n = parseInt(normalized, 10);
  if (!Number.isFinite(n) || n < 1) return 30;
  return Math.min(n, 3650);
}

/**
 * POST /api/webhooks/zalo-bot
 * Receives commands from Admin in Zalo Bot chat:
 *   /vip <email|uid> [days|trondoi]
 *   /unvip <email|uid>
 *   /check <email|uid>
 *   /help
 */
export async function POST(req: Request) {
  try {
    const config = await getZaloBotConfig();
    if (!config.botToken) {
      return NextResponse.json({ ok: true, skipped: "no_bot_token" });
    }

    // Verify Zalo Bot Platform secret token header if configured
    if (config.webhookSecret) {
      const incomingSecret =
        req.headers.get("x-bot-api-secret-token") ||
        req.headers.get("X-Bot-Api-Secret-Token") ||
        "";
      if (incomingSecret !== config.webhookSecret) {
        return NextResponse.json({ error: "Invalid secret token" }, { status: 401 });
      }
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ ok: true });
    }

    const msg = body?.message ?? body?.result?.message ?? body;
    const chatId = String(msg?.chat?.id ?? msg?.from?.id ?? "").trim();
    const rawText = String(msg?.text ?? "").trim();

    if (!chatId || !rawText) {
      return NextResponse.json({ ok: true });
    }

    // Only react to slash commands
    if (!rawText.startsWith("/")) {
      return NextResponse.json({ ok: true });
    }

    const reply = (text: string) =>
      sendZaloBotMessage({
        botToken: config.botToken,
        chatIds: chatId,
        text,
      });

    const parts = rawText.split(/\s+/).filter(Boolean);
    const cmd = parts[0].toLowerCase();

    // Allow anyone to check their own Chat ID with /id or /myid (helpful during initial setup)
    if (cmd === "/id" || cmd === "/myid") {
      await reply(
        [
          "🆔 Chat ID Zalo của bạn là:",
          chatId,
          "",
          "👉 Copy mã trên dán vào ô Chat ID trong https://admin.1fix.io.vn/plans rồi bấm Lưu cấu hình.",
        ].join("\n"),
      );
      return NextResponse.json({ ok: true });
    }

    // Enforce Admin Chat ID whitelist
    const allowedChatIds = parseChatIds(config.chatIds);
    if (!allowedChatIds.includes(chatId)) {
      await reply(
        [
          "⛔ Tài khoản này chưa được cấp quyền duyệt VIP.",
          `🆔 Chat ID của bạn: ${chatId}`,
          "👉 Dán mã này vào ô Chat ID trong Admin để cấp quyền.",
        ].join("\n"),
      );
      return NextResponse.json({ ok: true });
    }

    const target = parts[1];
    const extra = parts[2];

    if (cmd === "/help" || cmd === "/start") {
      await reply(
        [
          "🤖 LỆNH QUẢN TRỊ 1FIX VIP",
          "• /vip <email> <số_ngày> — Cấp VIP (VD: /vip a@gmail.com 90)",
          "• /vip <email> trondoi — Cấp VIP Trọn đời",
          "• /unvip <email> — Thu hồi VIP",
          "• /check <email> — Xem trạng thái VIP",
          `🆔 Chat ID của bạn: ${chatId}`,
        ].join("\n"),
      );
      return NextResponse.json({ ok: true });
    }

    if (!target) {
      await reply(
        "❗ Thiếu email hoặc UID.\nVí dụ: /vip khach@gmail.com 30",
      );
      return NextResponse.json({ ok: true });
    }

    const user = await resolveUser(target);
    if (!user) {
      await reply(`❌ Không tìm thấy tài khoản nào khớp với: ${target}`);
      return NextResponse.json({ ok: true });
    }

    if (cmd === "/check") {
      await reply(
        [
          "🔎 THÔNG TIN TÀI KHOẢN 1FIX",
          `👤 Tên: ${user.displayName}`,
          `📧 Email: ${user.email}`,
          `🆔 UID: ${user.uid}`,
          `👑 Trạng thái: ${user.isPremium ? "VIP" : "Miễn phí (Free)"}`,
          `📅 Hết hạn VIP: ${user.isPremium ? formatViDate(user.premiumExpiry) : "—"}`,
        ].join("\n"),
      );
      return NextResponse.json({ ok: true });
    }

    if (cmd === "/vip") {
      const days = parseDaysArg(extra);
      // If user already has active VIP in the future, extend from current expiry; otherwise from now
      const baseDate =
        user.isPremium &&
        user.premiumExpiry &&
        user.premiumExpiry.getTime() > Date.now()
          ? new Date(user.premiumExpiry.getTime())
          : new Date();
      baseDate.setDate(baseDate.getDate() + days);

      await adminDb
        .collection("users")
        .doc(user.uid)
        .set(
          {
            isPremium: true,
            premiumExpiry: Timestamp.fromDate(baseDate),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

      await setPremiumClaim(user.uid, true).catch((err) =>
        console.warn("[ZaloWebhook] setPremiumClaim warning:", err),
      );

      const durationLabel = days >= 3650 ? "Trọn đời (10 năm)" : `${days} ngày`;
      await reply(
        [
          "✅ ĐÃ KÍCH HOẠT VIP THÀNH CÔNG!",
          `👤 Khách: ${user.displayName}`,
          `📧 Email: ${user.email}`,
          `⏳ Cộng thêm: ${durationLabel}`,
          `📅 Hết hạn: ${formatViDate(baseDate)}`,
          "⚡ App của khách đã mở khóa VIP ngay lập tức.",
        ].join("\n"),
      );
      return NextResponse.json({ ok: true });
    }

    if (cmd === "/unvip") {
      await adminDb
        .collection("users")
        .doc(user.uid)
        .set(
          {
            isPremium: false,
            premiumExpiry: null,
            activeSubscriptionId: null,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

      await setPremiumClaim(user.uid, false).catch((err) =>
        console.warn("[ZaloWebhook] revoke claim warning:", err),
      );

      await reply(
        `🚫 Đã thu hồi VIP của tài khoản ${user.email} (${user.displayName}).`,
      );
      return NextResponse.json({ ok: true });
    }

    await reply("❓ Lệnh không hợp lệ. Gõ /help để xem hướng dẫn.");
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[ZaloWebhook] Error:", error);
    // Return 200 to prevent infinite webhook retries from Zalo
    return NextResponse.json({ ok: false });
  }
}
