import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { getZaloBotConfig, sendZaloBotMessage } from "@/lib/zalo-bot";
import { logActivity } from "@/lib/activity-log";

const SHORT_WINDOW_MS = 10 * 60 * 1000; // 10 phút
const SHORT_WINDOW_LIMIT = 30; // Tối đa 30 bài / 10 phút
const DAILY_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 giờ
const DAILY_LIMIT = 80; // Tối đa 80 bài / ngày -> nghi vấn cào dữ liệu
const MAX_STRIKES_BEFORE_LOCK = 3;

const BLOCKED_UA_PATTERNS = [
  /python-requests/i,
  /python-urllib/i,
  /aiohttp/i,
  /httpx/i,
  /scrapy/i,
  /curl\//i,
  /wget\//i,
  /go-http-client/i,
  /node-fetch/i,
  /puppeteer/i,
  /playwright/i,
  /selenium/i,
  /headlesschrome/i,
  /postmanruntime/i,
];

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
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Device-Id",
    "Cache-Control": "private, no-store",
  };
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (
    typeof value === "object" &&
    "toDate" in value &&
    typeof (value as { toDate: () => Date }).toDate === "function"
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return null;
}

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  const headers = corsHeaders(req);

  try {
    // 1. Block known scraper/CLI user agents immediately
    const ua = req.headers.get("user-agent") || "";
    if (!ua || BLOCKED_UA_PATTERNS.some((re) => re.test(ua))) {
      return NextResponse.json(
        { error: "forbidden_client", message: "Truy cập bị từ chối." },
        { status: 403, headers },
      );
    }

    // 2. Verify Firebase ID Token
    const authHeader = req.headers.get("authorization") || "";
    const idToken = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : "";
    if (!idToken) {
      return NextResponse.json(
        { error: "unauthorized", message: "Vui lòng đăng nhập để xem bài viết." },
        { status: 401, headers },
      );
    }

    const decoded = await adminAuth.verifyIdToken(idToken);
    const uid = decoded.uid;
    const isAnonymous = decoded.firebase?.sign_in_provider === "anonymous";

    const { id: articleId } = await context.params;
    if (!articleId || articleId.length > 128) {
      return NextResponse.json(
        { error: "invalid_id", message: "Mã bài viết không hợp lệ." },
        { status: 400, headers },
      );
    }

    // 3. Load article & user in parallel
    const [articleSnap, userSnap] = await Promise.all([
      adminDb.collection("articles").doc(articleId).get(),
      isAnonymous
        ? Promise.resolve(null)
        : adminDb.collection("users").doc(uid).get(),
    ]);

    if (!articleSnap.exists) {
      return NextResponse.json(
        { error: "not_found", message: "Không tìm thấy bài viết." },
        { status: 404, headers },
      );
    }

    const articleData = articleSnap.data() || {};
    const userData = userSnap?.data() || {};
    const email = (userData.email as string) || decoded.email || uid;
    const displayName =
      (userData.displayName as string) || decoded.name || email.split("@")[0];

    // 4. Account lock check
    if (!isAnonymous && userData.status === "disabled") {
      return NextResponse.json(
        {
          error: "account_locked",
          message:
            (userData.lockReason as string) ||
            "Tài khoản của bạn đã bị tạm khóa. Vui lòng liên hệ Admin qua Zalo.",
        },
        { status: 403, headers },
      );
    }

    // 5. VIP entitlement check (server-side enforcement)
    const isArticleVip = Boolean(articleData.isPremium);
    if (isArticleVip) {
      const expiryDate: Date | null =
        userData.premiumExpiry?.toDate?.() ?? null;
      const hasActiveVip =
        !isAnonymous &&
        Boolean(userData.isPremium) &&
        (expiryDate === null || expiryDate.getTime() > Date.now());

      if (!hasActiveVip) {
        return NextResponse.json(
          {
            error: "vip_required",
            message: "Bài viết này dành riêng cho hội viên 1Fix VIP.",
          },
          { status: 402, headers },
        );
      }
    }

    // 6. Anti-scraping rate limit per UID (skip for admins)
    const adminDoc = await adminDb.collection("admins").doc(uid).get();
    const isAdmin = adminDoc.exists && adminDoc.data()?.status !== "disabled";

    if (!isAdmin) {
      const now = Date.now();
      const rlRef = adminDb.collection("rate_limits").doc(uid);
      const rlSnap = await rlRef.get();
      const rl = rlSnap.data() || {};

      let shortStart = Number(rl.shortStart) || now;
      let shortCount = Number(rl.shortCount) || 0;
      let dailyStart = Number(rl.dailyStart) || now;
      let dailyCount = Number(rl.dailyCount) || 0;
      let strikes = Number(rl.strikes) || 0;

      if (now - shortStart > SHORT_WINDOW_MS) {
        shortStart = now;
        shortCount = 0;
      }
      if (now - dailyStart > DAILY_WINDOW_MS) {
        dailyStart = now;
        dailyCount = 0;
        strikes = 0;
      }

      shortCount += 1;
      dailyCount += 1;

      const exceededShort = shortCount > SHORT_WINDOW_LIMIT;
      const exceededDaily = dailyCount > DAILY_LIMIT;

      if (exceededShort) {
        strikes += 1;
      }

      await rlRef.set(
        {
          shortStart,
          shortCount,
          dailyStart,
          dailyCount,
          strikes,
          lastArticleId: articleId,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      // Auto-lock on severe scraping pattern (daily limit exceeded OR 3+ short-window strikes)
      if (!isAnonymous && (exceededDaily || strikes >= MAX_STRIKES_BEFORE_LOCK)) {
        const lockReason = `Hệ thống phát hiện hành vi truy cập/cào dữ liệu bất thường (${shortCount} bài/10 phút, ${dailyCount} bài/24 giờ). Tài khoản đã bị tạm khóa để bảo vệ dữ liệu.`;
        await adminDb.collection("users").doc(uid).set(
          {
            status: "disabled",
            lockReason,
            lockedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        const nowText = new Date().toLocaleString("vi-VN", {
          timeZone: "Asia/Ho_Chi_Minh",
        });

        await Promise.all([
          logActivity({
            type: "account_locked",
            title: `Chặn nghi vấn cào dữ liệu: ${displayName}`,
            description: `Email: ${email} • ${shortCount} bài/10p • ${dailyCount} bài/24h • Strikes: ${strikes}`,
            actor: "Hệ thống chống cào",
            targetUid: uid,
            targetEmail: email,
            source: "system",
            metadata: { shortCount, dailyCount, strikes, ua: ua.slice(0, 120) },
          }),
          getZaloBotConfig()
            .then(async (zaloCfg) => {
              if (!zaloCfg.enabled) return;
              await sendZaloBotMessage({
                text: [
                  "🚨 PHÁT HIỆN CÀO DỮ LIỆU — ĐÃ KHÓA TÀI KHOẢN",
                  `👤 Tài khoản: ${displayName}`,
                  `📧 Email: ${email}`,
                  `📊 Tốc độ: ${shortCount} bài / 10 phút | ${dailyCount} bài / 24h`,
                  `🕒 Lúc: ${nowText}`,
                  "",
                  "👉 Nếu xác minh là khách thật, mở khóa bằng lệnh:",
                  `/unlock ${email}`,
                ].join("\n"),
              });
            })
            .catch((err) => console.warn("[AntiScrape] Zalo alert error:", err)),
        ]);

        return NextResponse.json(
          { error: "account_locked", message: lockReason },
          { status: 403, headers },
        );
      }

      if (exceededShort) {
        return NextResponse.json(
          {
            error: "rate_limited",
            message:
              "Bạn đang mở quá nhiều bài liên tiếp. Vui lòng chờ vài phút rồi thử lại.",
          },
          { status: 429, headers },
        );
      }
    }

    // 7. Return full article content
    return NextResponse.json(
      {
        article: {
          id: articleSnap.id,
          title_vi: typeof articleData.title_vi === "string" ? articleData.title_vi : "",
          causes_vi:
            typeof articleData.causes_vi === "string"
              ? articleData.causes_vi
              : typeof articleData.content_vi === "string"
                ? articleData.content_vi
                : "",
          steps_vi: typeof articleData.steps_vi === "string" ? articleData.steps_vi : "",
          notes_vi: typeof articleData.notes_vi === "string" ? articleData.notes_vi : "",
          imageUrl: typeof articleData.imageUrl === "string" ? articleData.imageUrl : null,
          pdfUrl: typeof articleData.pdfUrl === "string" ? articleData.pdfUrl : null,
          videoUrl: typeof articleData.videoUrl === "string" ? articleData.videoUrl : null,
          category: typeof articleData.category === "string" ? articleData.category : "",
          brand: typeof articleData.brand === "string" ? articleData.brand : "",
          isPremium: isArticleVip,
          viewCount:
            typeof articleData.viewCount === "number" ? articleData.viewCount : 0,
          translations:
            articleData.translations && typeof articleData.translations === "object"
              ? articleData.translations
              : {},
          createdAt: toIso(articleData.createdAt),
          updatedAt: toIso(articleData.updatedAt),
        },
      },
      { headers },
    );
  } catch (error) {
    console.error("GET /api/articles/[id] error:", error);
    return NextResponse.json(
      { error: "server_error", message: "Không thể tải nội dung bài viết." },
      { status: 500, headers },
    );
  }
}
