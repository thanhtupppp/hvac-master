"use client";

import { useState, useEffect, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { auth } from "@/lib/firebase";
import {
  QrCode,
  Save,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ChevronDown,
  ChevronUp,
} from "lucide-react";

const VIETQR_BANKS = [
  { id: "MB", name: "MB Bank (Quân Đội)" },
  { id: "VCB", name: "Vietcombank" },
  { id: "TCB", name: "Techcombank" },
  { id: "ACB", name: "ACB (Á Châu)" },
  { id: "BIDV", name: "BIDV" },
  { id: "ICB", name: "VietinBank" },
  { id: "VPB", name: "VPBank" },
  { id: "TPB", name: "TPBank" },
  { id: "STB", name: "Sacombank" },
  { id: "VIB", name: "VIB" },
  { id: "SHB", name: "SHB" },
  { id: "OCB", name: "OCB" },
  { id: "MSB", name: "MSB" },
  { id: "HDB", name: "HDBank" },
  { id: "VBA", name: "Agribank" },
];

export default function PaymentConfigCard() {
  const [expanded, setExpanded] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [bankId, setBankId] = useState("");
  const [bankName, setBankName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [accountName, setAccountName] = useState("");
  const [zaloPhone, setZaloPhone] = useState("");
  const [transferPrefix, setTransferPrefix] = useState("1FIX");
  const [note, setNote] = useState("");

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) return;
      const res = await fetch("/api/payment-config", {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = await res.json();
      if (res.ok && data.config) {
        setBankId(data.config.bankId || "");
        setBankName(data.config.bankName || "");
        setAccountNumber(data.config.accountNumber || "");
        setAccountName(data.config.accountName || "");
        setZaloPhone(data.config.zaloPhone || "");
        setTransferPrefix(data.config.transferPrefix || "1FIX");
        setNote(data.config.note || "");
      }
    } catch {
      // ignore initial load error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleBankSelect = (val: string | null) => {
    const code = val || "";
    setBankId(code);
    const found = VIETQR_BANKS.find((b) => b.id === code);
    if (found) setBankName(found.name);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) throw new Error("Vui lòng đăng nhập lại.");

      const res = await fetch("/api/payment-config", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          bankId,
          bankName,
          accountNumber,
          accountName,
          zaloPhone,
          transferPrefix,
          note,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Lưu thất bại.");

      setFeedback({
        type: "success",
        text: "Đã lưu cấu hình VietQR & đồng bộ lên cdn.1fix.io.vn/data/payment.json!",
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

  const previewQrUrl =
    bankId && accountNumber
      ? `https://img.vietqr.io/image/${encodeURIComponent(bankId)}-${encodeURIComponent(accountNumber)}-compact2.png?amount=99000&addInfo=${encodeURIComponent(`${transferPrefix || "1FIX"} DEMO`)}&accountName=${encodeURIComponent(accountName)}`
      : null;

  return (
    <Card className="border-border bg-card mb-6">
      <CardHeader
        className="flex flex-row items-center justify-between cursor-pointer select-none"
        onClick={() => setExpanded((v) => !v)}
      >
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/15 text-[#38BDF8]">
            <QrCode className="h-5 w-5" />
          </div>
          <div>
            <CardTitle className="text-lg">
              Cấu hình thanh toán VietQR &amp; Zalo duyệt tay
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              {bankId && accountNumber
                ? `Đang dùng: ${bankName || bankId} — STK ${accountNumber} ${zaloPhone ? `• Zalo ${zaloPhone}` : ""}`
                : "Chưa cấu hình STK ngân hàng. Điền thông tin bên dưới để app tự tạo mã VietQR cho khách."}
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
              Đang tải cấu hình VietQR...
            </div>
          ) : (
            <form
              onSubmit={handleSave}
              className="grid gap-6 lg:grid-cols-3 items-start"
            >
              <div className="lg:col-span-2 space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label>Ngân hàng nhận tiền (VietQR)</Label>
                    <Select value={bankId} onValueChange={handleBankSelect}>
                      <SelectTrigger className="bg-[#181A20] border-border">
                        <SelectValue placeholder="Chọn ngân hàng..." />
                      </SelectTrigger>
                      <SelectContent>
                        {VIETQR_BANKS.map((b) => (
                          <SelectItem key={b.id} value={b.id}>
                            {b.id} — {b.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="accountNumber">Số tài khoản</Label>
                    <Input
                      id="accountNumber"
                      value={accountNumber}
                      onChange={(e) => setAccountNumber(e.target.value)}
                      placeholder="VD: 0123456789"
                      className="bg-[#181A20] border-border"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="accountName">
                      Tên chủ tài khoản (IN HOA không dấu)
                    </Label>
                    <Input
                      id="accountName"
                      value={accountName}
                      onChange={(e) => setAccountName(e.target.value)}
                      placeholder="VD: NGUYEN VAN A"
                      className="bg-[#181A20] border-border"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="zaloPhone">
                      Số điện thoại Zalo hỗ trợ / nhận biên lai
                    </Label>
                    <Input
                      id="zaloPhone"
                      value={zaloPhone}
                      onChange={(e) => setZaloPhone(e.target.value)}
                      placeholder="VD: 0912345678"
                      className="bg-[#181A20] border-border"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="space-y-2">
                    <Label htmlFor="transferPrefix">Tiền tố nội dung CK</Label>
                    <Input
                      id="transferPrefix"
                      value={transferPrefix}
                      onChange={(e) => setTransferPrefix(e.target.value)}
                      placeholder="1FIX"
                      className="bg-[#181A20] border-border"
                    />
                  </div>
                  <div className="sm:col-span-2 space-y-2">
                    <Label htmlFor="paymentNote">Hướng dẫn cho khách</Label>
                    <Input
                      id="paymentNote"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Sau khi chuyển khoản, gửi ảnh qua Zalo để kích hoạt VIP..."
                      className="bg-[#181A20] border-border"
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button
                    type="submit"
                    disabled={saving}
                    className="rounded-full bg-primary hover:bg-[#0284C7] text-white px-6"
                  >
                    {saving ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Save className="h-4 w-4" />
                    )}
                    {saving ? "Đang lưu..." : "Lưu cấu hình VietQR"}
                  </Button>
                </div>
              </div>

              {/* Preview QR */}
              <div className="rounded-2xl border border-border bg-[#181A20] p-4 flex flex-col items-center text-center">
                <span className="text-xs font-medium text-muted-foreground mb-2">
                  Xem trước mã VietQR (mẫu 99.000đ)
                </span>
                {previewQrUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={previewQrUrl}
                    alt="VietQR Preview"
                    className="w-52 rounded-xl bg-white p-1"
                  />
                ) : (
                  <div className="w-52 h-52 rounded-xl border border-dashed border-border flex items-center justify-center text-xs text-muted-foreground px-4">
                    Chọn ngân hàng &amp; nhập số tài khoản để xem mã QR
                  </div>
                )}
              </div>
            </form>
          )}
        </CardContent>
      )}
    </Card>
  );
}
