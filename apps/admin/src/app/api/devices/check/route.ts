import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { adminAuth, adminDb } from "@/lib/firebase-admin";
import { getZaloBotConfig, sendZaloBotMessage } from "@/lib/zalo-bot";
import { logActivity } from "@/lib/activity-log";

const DEFAULT_MAX_DEVICES = 2;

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

interface RegisteredDevice {
  id: string;
  name: string;
  platform: string;
  firstSeenAt: string;
  lastSeenAt: string;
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
    const uid = decoded.uid;

    // Skip anonymous accounts
    if (decoded.firebase?.sign_in_provider === "anonymous") {
      return NextResponse.json({ allowed: true }, { headers });
    }

    const body = (await req.json().catch(() => ({}))) as {
      deviceId?: string;
      deviceName?: string;
      platform?: string;
    };

    const deviceId = (body.deviceId || "").trim().slice(0, 128);
    const deviceName = (body.deviceName || "Thiết bị không rõ").trim().slice(0, 80);
    const platform = (body.platform || "unknown").trim().slice(0, 40);

    if (!deviceId) {
      return NextResponse.json(
        { error: "Missing deviceId." },
        { status: 400, headers },
      );
    }

    const userRef = adminDb.collection("users").doc(uid);
    const userSnap = await userRef.get();
    const userData = userSnap.data() || {};
    const email = (userData.email as string) || decoded.email || uid;
    const displayName =
      (userData.displayName as string) || decoded.name || email.split("@")[0];

    // 1. Account already locked
    if (userData.status === "disabled") {
      return NextResponse.json(
        {
          allowed: false,
          reason: "account_locked",
          message:
            (userData.lockReason as string) ||
            "Tài khoản của bạn đã bị tạm khóa do vi phạm điều khoản sử dụng. Vui lòng liên hệ Admin qua Zalo để được hỗ trợ.",
        },
        { headers },
      );
    }

    const maxDevices =
      typeof userData.maxDevices === "number" && userData.maxDevices >= 1
        ? userData.maxDevices
        : DEFAULT_MAX_DEVICES;

    const devices: RegisteredDevice[] = Array.isArray(userData.devices)
      ? (userData.devices as RegisteredDevice[])
      : [];

    const nowIso = new Date().toISOString();
    const existingIndex = devices.findIndex((d) => d.id === deviceId);

    // 2. Device already registered -> refresh lastSeenAt
    if (existingIndex >= 0) {
      const updatedDevices = [...devices];
      updatedDevices[existingIndex] = {
        ...updatedDevices[existingIndex],
        name: deviceName || updatedDevices[existingIndex].name,
        platform: platform || updatedDevices[existingIndex].platform,
        lastSeenAt: nowIso,
      };
      await userRef.set(
        {
          devices: updatedDevices,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      return NextResponse.json(
        { allowed: true, deviceCount: updatedDevices.length, maxDevices },
        { headers },
      );
    }

    // 3. New device within limit -> register
    if (devices.length < maxDevices) {
      const newDevice: RegisteredDevice = {
        id: deviceId,
        name: deviceName,
        platform,
        firstSeenAt: nowIso,
        lastSeenAt: nowIso,
      };
      const updatedDevices = [...devices, newDevice];
      await userRef.set(
        {
          email: email.toLowerCase(),
          displayName,
          status: userData.status || "active",
          devices: updatedDevices,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      return NextResponse.json(
        { allowed: true, deviceCount: updatedDevices.length, maxDevices },
        { headers },
      );
    }

    // 4. VIOLATION: Device #3+ not registered -> Auto-lock account + Alert Admin!
    const lockReason = `Vi phạm điều khoản: đăng nhập quá giới hạn ${maxDevices} thiết bị (phát hiện thiết bị lạ: ${deviceName} - ${platform}).`;
    await userRef.set(
      {
        status: "disabled",
        lockReason,
        lockedAt: FieldValue.serverTimestamp(),
        lastViolationDevice: {
          id: deviceId,
          name: deviceName,
          platform,
          detectedAt: nowIso,
        },
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    // Log activity + send Zalo Bot alert (non-blocking)
    const nowText = new Date().toLocaleString("vi-VN", {
      timeZone: "Asia/Ho_Chi_Minh",
    });
    const registeredList = devices
      .map((d, i) => `  ${i + 1}. ${d.name} (${d.platform})`)
      .join("\n");

    await Promise.all([
      logActivity({
        type: "account_locked",
        title: `Tự động khóa tài khoản: ${displayName} (vượt quá ${maxDevices} thiết bị)`,
        description: `Email: ${email} • Thiết bị thứ ${devices.length + 1}: ${deviceName} (${platform})`,
        actor: "Hệ thống chống chia sẻ",
        targetUid: uid,
        targetEmail: email,
        source: platform.toLowerCase().includes("web")
          ? "app_web"
          : "app_android",
        metadata: { maxDevices, devicesCount: devices.length, deviceId, deviceName, platform },
      }),
      getZaloBotConfig()
        .then(async (zaloCfg) => {
          if (!zaloCfg.enabled) return;
          await sendZaloBotMessage({
            text: [
              "🚨 KHÓA TÀI KHOẢN VI PHẠM — VƯỢT QUÁ 2 THIẾT BỊ",
              `👤 Khách: ${displayName}`,
              `📧 Email: ${email}`,
              `📱 Thiết bị đã đăng ký (${devices.length}/${maxDevices}):`,
              registeredList,
              `⛔ Thiết bị lạ bị chặn: ${deviceName} (${platform})`,
              `🕒 Lúc: ${nowText}`,
              "",
              "👉 Nếu muốn mở khóa & reset thiết bị, gửi lệnh:",
              `/unlock ${email}`,
            ].join("\n"),
          });
        })
        .catch((err) => console.warn("[DeviceCheck] Zalo alert error:", err)),
    ]);

    return NextResponse.json(
      {
        allowed: false,
        reason: "device_limit_exceeded",
        maxDevices,
        message: lockReason,
      },
      { headers },
    );
  } catch (error) {
    console.error("POST /api/devices/check error:", error);
    // Fail-open on unexpected server error so legitimate users aren't blocked
    return NextResponse.json({ allowed: true, degraded: true }, { headers });
  }
}
