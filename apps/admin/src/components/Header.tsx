"use client";

import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import {
  LogOut,
  CloudUpload,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Smartphone,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { publishCatalogToCdn } from "@/lib/publish-catalog";

const navItems = [
  { label: "Tổng quan", href: "/" },
  { label: "Bài viết", href: "/articles" },
  { label: "Danh mục", href: "/categories" },
  { label: "Hãng", href: "/brands" },
  { label: "Người dùng", href: "/users" },
  { label: "Thanh toán", href: "/payments" },
  { label: "Gói VIP", href: "/plans" },
  { label: "Phát hành App", href: "/releases", icon: Smartphone },
];

export default function Header() {
  const { logout, user } = useAuth();
  const pathname = usePathname();
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishStatus, setPublishStatus] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const handlePublishCatalog = async () => {
    if (isPublishing) return;
    setIsPublishing(true);
    setPublishStatus(null);
    try {
      const result = await publishCatalogToCdn();
      setPublishStatus({
        type: "success",
        text: `Đã đồng bộ ${result.articleCount} bài lên CDN`,
      });
      setTimeout(() => setPublishStatus(null), 5000);
    } catch (error: unknown) {
      setPublishStatus({
        type: "error",
        text:
          error instanceof Error ? error.message : "Đồng bộ CDN thất bại.",
      });
      setTimeout(() => setPublishStatus(null), 6000);
    } finally {
      setIsPublishing(false);
    }
  };

  return (
    <header className="sticky top-0 z-30 flex h-16 items-center border-b border-border bg-card/95 backdrop-blur px-6">
      <Link href="/" className="flex items-center gap-2.5 shrink-0">
        <div className="relative h-9 w-9 overflow-hidden rounded-xl border border-border bg-[#181A20]">
          <Image
            src="/logo-1fix.png"
            alt="1Fix"
            fill
            sizes="36px"
            className="object-cover"
          />
        </div>
        <div className="flex items-baseline gap-1.5">
          <span className="font-bold text-lg tracking-tight text-white">
            1Fix
          </span>
          <span className="text-xs font-semibold uppercase tracking-wider text-[#38BDF8]">
            Admin
          </span>
        </div>
      </Link>

      <nav className="ml-8 flex items-center gap-1 overflow-x-auto text-sm font-medium">
        {navItems.map((item) => {
          const isActive =
            item.href === "/"
              ? pathname === "/"
              : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors whitespace-nowrap ${
                isActive
                  ? "bg-primary/20 text-[#38BDF8] font-semibold"
                  : "text-muted-foreground hover:bg-secondary hover:text-white"
              }`}
            >
              {Icon && <Icon className="h-3.5 w-3.5" />}
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="ml-auto flex items-center gap-3 shrink-0">
        {publishStatus && (
          <div
            className={`hidden xl:flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border ${
              publishStatus.type === "success"
                ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                : "bg-red-500/10 text-red-400 border-red-500/30"
            }`}
          >
            {publishStatus.type === "success" ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <AlertCircle className="h-3.5 w-3.5" />
            )}
            <span>{publishStatus.text}</span>
          </div>
        )}

        <Button
          variant="outline"
          size="sm"
          onClick={handlePublishCatalog}
          disabled={isPublishing}
          className="border-primary/40 bg-primary/10 text-[#38BDF8] hover:bg-primary/20 hover:text-white"
          title="Xuất catalog.json mới nhất lên cdn.1fix.io.vn"
        >
          {isPublishing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <CloudUpload className="h-4 w-4" />
          )}
          <span className="hidden sm:inline">
            {isPublishing ? "Đang đồng bộ..." : "Đồng bộ CDN"}
          </span>
        </Button>

        <div
          className="h-8 w-8 rounded-full bg-primary text-white flex items-center justify-center font-bold text-sm"
          title={user?.email || "Admin"}
        >
          {user?.email?.charAt(0).toUpperCase() || "A"}
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={logout}
          title="Đăng xuất"
          className="text-muted-foreground hover:text-red-400"
        >
          <LogOut className="h-5 w-5" />
        </Button>
      </div>
    </header>
  );
}
