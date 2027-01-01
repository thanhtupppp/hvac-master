import { adminDb } from "@/lib/firebase-admin";

export interface ZaloBotConfig {
  enabled: boolean;
  botToken: string;
  chatIds: string; // Một hoặc nhiều chat_id Admin, cách nhau bằng dấu phẩy
  webhookSecret?: string; // Secret token xác thực webhook từ Zalo Bot Platform
  webhookUrl?: string;
  notifyNewUser: boolean;
  notifyVipRequest: boolean;
  notifyVipGranted: boolean;
  updatedAt?: string;
}

export const DEFAULT_ZALO_BOT_CONFIG: ZaloBotConfig = {
  enabled: false,
  botToken: "",
  chatIds: "",
  webhookSecret: "",
  webhookUrl: "",
  notifyNewUser: true,
  notifyVipRequest: true,
  notifyVipGranted: true,
};

export function parseChatIds(chatIds: string): string[] {
  return (chatIds || "")
    .split(/[,\n;\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function getZaloBotConfig(): Promise<ZaloBotConfig> {
  try {
    const snap = await adminDb.collection("app_config").doc("zalo_bot").get();
    if (!snap.exists) return DEFAULT_ZALO_BOT_CONFIG;
    return {
      ...DEFAULT_ZALO_BOT_CONFIG,
      ...(snap.data() as Partial<ZaloBotConfig>),
    };
  } catch (error) {
    console.error("[ZaloBot] Failed to load config:", error);
    return DEFAULT_ZALO_BOT_CONFIG;
  }
}

export async function sendZaloBotMessage(params: {
  text: string;
  botToken?: string;
  chatIds?: string;
}): Promise<{ ok: boolean; sentCount: number; error?: string }> {
  const config =
    params.botToken && params.chatIds
      ? {
          enabled: true,
          botToken: params.botToken.trim(),
          chatIds: params.chatIds.trim(),
        }
      : await getZaloBotConfig();

  if (!config.enabled) {
    return { ok: false, sentCount: 0, error: "Zalo Bot đang tắt." };
  }

  const token = config.botToken.trim();
  const chatIdList = parseChatIds(config.chatIds);

  if (!token || chatIdList.length === 0) {
    return {
      ok: false,
      sentCount: 0,
      error: "Chưa cấu hình Bot Token hoặc Chat ID.",
    };
  }

  const endpoint = `https://bot-api.zapps.me/bot${encodeURIComponent(token)}/sendMessage`;
  let sentCount = 0;
  let lastError: string | undefined;

  for (const chatId of chatIdList) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: params.text,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.ok !== false) {
        sentCount++;
      } else {
        lastError =
          data?.description ||
          data?.message ||
          `Zalo Bot API trả về HTTP ${res.status}`;
        console.error(`[ZaloBot] Send failed for chat_id=${chatId}:`, lastError);
      }
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : "Lỗi kết nối Zalo Bot.";
      console.error(`[ZaloBot] Network error for chat_id=${chatId}:`, err);
    }
  }

  return {
    ok: sentCount > 0,
    sentCount,
    error: sentCount > 0 ? undefined : lastError,
  };
}

export async function registerZaloWebhook(params: {
  botToken: string;
  webhookUrl: string;
  secretToken: string;
}): Promise<{ ok: boolean; error?: string }> {
  try {
    const endpoint = `https://bot-api.zapps.me/bot${encodeURIComponent(params.botToken.trim())}/setWebhook`;
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: params.webhookUrl,
        secret_token: params.secretToken,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      return {
        ok: false,
        error:
          data?.description ||
          data?.message ||
          `setWebhook trả về HTTP ${res.status}`,
      };
    }
    return { ok: true };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Lỗi gọi setWebhook.",
    };
  }
}
