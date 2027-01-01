"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { auth } from "@/lib/firebase";
import {
  Bot,
  Save,
  Send,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
  Search,
  Webhook,
} from "lucide-react";

export default function ZaloBotConfigCard() {
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [settingWebhook, setSettingWebhook] = useState(false);
  const [webhookUrl, setWebhookUrl] = useState("");

  const [enabled, setEnabled] = useState(false);
  const [botToken, setBotToken] = useState("");
  const [hasBotToken, setHasBotToken] = useState(false);
  const [botTokenMasked, setBotTokenMasked] = useState("");
  const [chatIds, setChatIds] = useState("");
  const [notifyNewUser, setNotifyNewUser] = useState(true);
  const [notifyVipRequest, setNotifyVipRequest] = useState(true);
  const [notifyVipGranted, setNotifyVipGranted] = useState(true);

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const res = await fetch("/api/zalo-bot-config", {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (res.ok && data.config) {
        setEnabled(Boolean(data.config.enabled));
        setHasBotToken(Boolean(data.config.hasBotToken));
        setBotTokenMasked(data.config.botTokenMasked || "");
        setChatIds(data.config.chatIds || "");
        setNotifyNewUser(data.config.notifyNewUser !== false);
        setNotifyVipRequest(data.config.notifyVipRequest !== false);
        setNotifyVipGranted(data.config.notifyVipGranted !== false);
        setWebhookUrl(data.config.webhookUrl || "");
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Vui lòng đăng nhập lại.");

      const res = await fetch("/api/zalo-bot-config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          enabled,
          botToken,
          chatIds,
          notifyNewUser,
          notifyVipRequest,
          notifyVipGranted,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Lưu thất bại.");

      setBotToken("");
      setHasBotToken(Boolean(data.config?.hasBotToken));
      setBotTokenMasked(data.config?.botTokenMasked || "");
      setFeedback({
        type: "success",
        text: "Đã lưu cấu hình Bot Zalo thành công!",
      });
    } catch (error: unknown) {
      setFeedback({
        type: "error",
        text: error instanceof Error ? error.message : "Lưu cấu hình thất bại.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDetectChatId = async () => {
    setDetecting(true);
    setFeedback(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Vui lòng đăng nhập lại.");

      const res = await fetch("/api/zalo-bot-config", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          botToken: botToken.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Không dò được Chat ID.");

      const detectedIds: string = data.chatIds || "";
      if (detectedIds) {
        const merged = Array.from(
          new Set(
            `${chatIds},${detectedIds}`
              .split(/[,\n;\s]+/)
              .map((s) => s.trim())
              .filter(Boolean),
          ),
        ).join(", ");
        setChatIds(merged);
      }

      const names = Array.isArray(data.chats)
        ? data.chats
            .map((c: { id: string; name?: string }) =>
              c.name ? `${c.name} (${c.id})` : c.id,
            )
            .join(", ")
        : detectedIds;

      setFeedback({
        type: "success",
        text: `Đã dò thấy Chat ID: ${names}. Hãy bấm "Gửi tin nhắn thử" và "Lưu cấu hình"!`,
      });
    } catch (error: unknown) {
      setFeedback({
        type: "error",
        text:
          error instanceof Error ? error.message : "Không thể dò Chat ID.",
      });
    } finally {
      setDetecting(false);
    }
  };

  const handleSetWebhook = async () => {
    setSettingWebhook(true);
    setFeedback(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Vui lòng đăng nhập lại.");

      const res = await fetch("/api/zalo-bot-config", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          action: "setWebhook",
          botToken: botToken.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Đăng ký Webhook thất bại.");

      setWebhookUrl(data.webhookUrl || "");
      setFeedback({
        type: "success",
        text: `Đã bật duyệt VIP trực tiếp từ Zalo! Bạn có thể nhắn "/help" hoặc "/vip email 30" cho Bot ngay bây giờ.`,
      });
    } catch (error: unknown) {
      setFeedback({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Đăng ký Webhook Zalo thất bại.",
      });
    } finally {
      setSettingWebhook(false);
    }
  };

  const handleTestSend = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Vui lòng đăng nhập lại.");

      const res = await fetch("/api/zalo-bot-config", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          botToken: botToken.trim() || undefined,
          chatIds: chatIds.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gửi tin thử thất bại.");

      setFeedback({
        type: "success",
        text: `Đã gửi tin nhắn thử tới ${data.sentCount} Chat ID! Hãy kiểm tra Zalo của bạn.`,
      });
    } catch (error: unknown) {
      setFeedback({
        type: "error",
        text: error instanceof Error ? error.message : "Gửi tin thử thất bại.",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <Card className="border-border bg-card mb-6">
      <CardHeader
        className="flex flex-row items-center justify-between cursor-pointer select-none"
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Bot className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-lg">
              Thông báo tự động qua Bot Zalo (Zalo Bot Platform)
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              {enabled && hasBotToken && chatIds
                ? `Đang bật — gửi thông báo tới Chat ID: ${chatIds}`
                : "Chưa bật. Điền Bot Token & Chat ID để nhận tin nhắn ngay khi có người dùng mới hoặc yêu cầu nâng cấp VIP."}
            </p>
          </div>
        </div>
        <Button type="button" variant="ghost" size="icon">
          {expanded ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </Button>
      </CardHeader>

      {expanded && (
        <CardContent>
          {feedback && (
            <div
              className={`mb-4 flex items-center gap-2 rounded-xl border p-3 text-sm ${
                feedback.type === "success"
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-400"
                  : "bg-red-500/10 border-red-500/30 text-red-400"
              }`}
            >
              {feedback.type === "success" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {loading ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              Đang tải cấu hình Bot Zalo...
            </div>
          ) : (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="flex items-center space-x-2">
                <Checkbox
                  id="zaloBotEnabled"
                  checked={enabled}
                  onCheckedChange={(c) => setEnabled(c === true)}
                />
                <Label
                  htmlFor="zaloBotEnabled"
                  className="cursor-pointer font-semibold"
                >
                  Bật gửi thông báo tự động qua Bot Zalo (`bot-api.zapps.me`)
                </Label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="zaloBotToken">
                    Bot Token{" "}
                    {hasBotToken && (
                      <span className="text-xs text-emerald-400 font-normal">
                        (Đã lưu: {botTokenMasked} — để trống nếu không đổi)
                      </span>
                    )}
                  </Label>
                  <Input
                    id="zaloBotToken"
                    type="password"
                    value={botToken}
                    onChange={(e) => setBotToken(e.target.value)}
                    placeholder={
                      hasBotToken
                        ? "Nhập token mới nếu muốn thay thế..."
                        : "VD: 123456789:ABCDEF..."
                    }
                    className="bg-[#181A20] border-border"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="zaloChatIds">
                    Chat ID nhận thông báo (nhiều ID cách nhau bằng dấu phẩy)
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="zaloChatIds"
                      value={chatIds}
                      onChange={(e) => setChatIds(e.target.value)}
                      placeholder="VD: 1234567890abcdef"
                      className="bg-[#181A20] border-border"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      onClick={handleDetectChatId}
                      disabled={detecting || saving || testing}
                      className="shrink-0 border-primary/40 text-[#38BDF8] hover:bg-primary/15"
                      title="Nhắn 1 tin bất kỳ cho Bot trên Zalo rồi bấm nút này"
                    >
                      {detecting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                      <span>{detecting ? "Đang dò..." : "Tự dò"}</span>
                    </Button>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-6 pt-1">
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="notifyNewUser"
                    checked={notifyNewUser}
                    onCheckedChange={(c) => setNotifyNewUser(c === true)}
                  />
                  <Label htmlFor="notifyNewUser" className="cursor-pointer text-sm">
                    Báo khi có người dùng mới đăng ký
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="notifyVipRequest"
                    checked={notifyVipRequest}
                    onCheckedChange={(c) => setNotifyVipRequest(c === true)}
                  />
                  <Label
                    htmlFor="notifyVipRequest"
                    className="cursor-pointer text-sm"
                  >
                    Báo khi khách bấm yêu cầu nâng cấp VIP
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <Checkbox
                    id="notifyVipGranted"
                    checked={notifyVipGranted}
                    onCheckedChange={(c) => setNotifyVipGranted(c === true)}
                  />
                  <Label
                    htmlFor="notifyVipGranted"
                    className="cursor-pointer text-sm"
                  >
                    Báo xác nhận khi Admin cấp VIP thành công
                  </Label>
                </div>
              </div>

              <div className="rounded-xl border border-border bg-[#181A20] p-3.5 text-xs text-muted-foreground space-y-1">
                <div className="font-semibold text-white">
                  Lệnh duyệt VIP trực tiếp trong chat Zalo (sau khi bấm Bật Webhook):
                </div>
                <div>
                  • <code className="text-[#38BDF8]">/vip email@gmail.com 30</code> (hoặc <code>90</code>, <code>365</code>, <code>trondoi</code>) — Kích hoạt / gia hạn VIP ngay lập tức
                </div>
                <div>
                  • <code className="text-[#38BDF8]">/unvip email@gmail.com</code> — Thu hồi VIP &nbsp;|&nbsp; <code className="text-[#38BDF8]">/check email@gmail.com</code> — Xem hạn VIP
                </div>
                {webhookUrl && (
                  <div className="text-emerald-400 pt-1">
                    ✓ Webhook đang trỏ về: <code>{webhookUrl}</code>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-border">
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleSetWebhook}
                  disabled={settingWebhook || testing || saving}
                  className="border-emerald-500/40 text-emerald-400 hover:bg-emerald-500/10"
                >
                  {settingWebhook ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Webhook className="h-4 w-4" />
                  )}
                  {settingWebhook
                    ? "Đang bật Webhook..."
                    : "Bật duyệt VIP qua Zalo"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleTestSend}
                  disabled={testing || saving || settingWebhook}
                  className="border-border"
                >
                  {testing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Send className="h-4 w-4" />
                  )}
                  {testing ? "Đang gửi thử..." : "Gửi tin nhắn thử"}
                </Button>
                <Button
                  type="submit"
                  disabled={saving || testing}
                  className="rounded-full bg-primary hover:bg-[#0284C7] text-white px-6"
                >
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  {saving ? "Đang lưu..." : "Lưu cấu hình Bot Zalo"}
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      )}
    </Card>
  );
}
