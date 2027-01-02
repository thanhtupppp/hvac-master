"use client";

import { useState, useEffect } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import {
  LogOut,
  CloudUpload,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Smartphone,
  Menu,
  X,
  LayoutDashboard,
  FileText,
  FolderTree,
  Building2,
  Users,
  CreditCard,
  Crown,
  Activity,
} from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { publishCatalogToCdn } from "@/lib/publish-catalog";

const navItems = [
  { label: "Tổng quan", href: "/", icon: LayoutDashboard },
  { label: "Bài viết", href: "/articles", icon: FileText },
  { label: "Danh mục", href: "/categories", icon: FolderTree },
  { label: "Hãng", href: "/brands", icon: Building2 },
  { label: "Người dùng", href: "/users", icon: Users },
  { label: "Thanh toán", href: "/payments", icon: CreditCard },
  { label: "Hoạt động", href: "/activity", icon: Activity },
  { label: "Gói VIP", href: "/plans", icon: Crown },
  { label: "Phát hành App", href: "/releases", icon: Smartphone },
];

export default function Header() {
  const { logout, user } = useAuth();
  const pathname = usePathname();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [publishStatus, setPublishStatus] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  // Đóng menu mobile khi chuyển trang
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [pathname]);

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
    <>
      <header className="sticky top-0 z-40 flex h-16 items-center border-b border-border bg-card/95 backdrop-blur px-4 lg:px-6">
        {/* Nút Menu Hamburger cho Mobile/Tablet */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setMobileMenuOpen((prev) => !prev)}
          className="mr-2 lg:hidden text-white hover:bg-secondary"
          aria-label={mobileMenuOpen ? "Đóng menu" : "Mở menu"}
          aria-expanded={mobileMenuOpen}
        >
          {mobileMenuOpen ? (
            <X className="h-5 w-5" />
          ) : (
            <Menu className="h-5 w-5" />
          )}
        </Button>

        {/* Brand Logo */}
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

        {/* Desktop Nav */}
        <nav className="ml-8 hidden lg:flex items-center gap-1 overflow-x-auto text-sm font-medium">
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
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </Link>
            );
          })}
        </nav>

        {/* Right Actions */}
        <div className="ml-auto flex items-center gap-2 sm:gap-3 shrink-0">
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
            className="hidden sm:inline-flex text-muted-foreground hover:text-red-400"
          >
            <LogOut className="h-5 w-5" />
          </Button>
        </div>
      </header>

      {/* Mobile Status Toast Banner */}
      {publishStatus && (
        <div
          className={`xl:hidden flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium border-b ${
            publishStatus.type === "success"
              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
              : "bg-red-500/10 text-red-400 border-red-500/30"
          }`}
        >
          {publishStatus.type === "success" ? (
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{publishStatus.text}</span>
        </div>
      )}

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          {/* Backdrop */}
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={() => setMobileMenuOpen(false)}
          />

          {/* Drawer Panel */}
          <aside className="relative z-10 flex h-full w-72 max-w-[82vw] flex-col border-r border-border bg-[#1F222A] shadow-2xl">
            <div className="flex h-16 items-center justify-between border-b border-border px-4">
              <div className="flex items-center gap-2.5">
                <div className="relative h-8 w-8 overflow-hidden rounded-lg border border-border bg-[#181A20]">
                  <Image
                    src="/logo-1fix.png"
                    alt="1Fix"
                    fill
                    sizes="32px"
                    className="object-cover"
                  />
                </div>
                <span className="font-bold text-base text-white">
                  1Fix <span className="text-[#38BDF8]">Admin</span>
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Đóng menu"
              >
                <X className="h-5 w-5" />
              </Button>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-1">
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
                    onClick={() => setMobileMenuOpen(false)}
                    className={`flex items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-medium transition-colors ${
                      isActive
                        ? "bg-primary/20 text-[#38BDF8] font-semibold"
                        : "text-muted-foreground hover:bg-secondary hover:text-white"
                    }`}
                  >
                    <Icon className="h-4.5 w-4.5 shrink-0" />
                    <span>{item.label}</span>
                  </Link>
                );
              })}
            </nav>

            <div className="border-t border-border p-4 space-y-3">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-full bg-primary text-white flex items-center justify-center font-bold text-sm shrink-0">
                  {user?.email?.charAt(0).toUpperCase() || "A"}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-white truncate">
                    Quản trị viên
                  </div>
                  <div className="text-xs text-muted-foreground truncate">
                    {user?.email || "admin@1fix.io.vn"}
                  </div>
                </div>
              </div>
              <Button
                variant="outline"
                onClick={() => {
                  setMobileMenuOpen(false);
                  logout();
                }}
                className="w-full justify-start gap-2 border-red-500/30 text-red-400 hover:bg-red-500/10 hover:text-red-300"
              >
                <LogOut className="h-4 w-4" />
                Đăng xuất
              </Button>
            </div>
          </aside>
        </div>
      )}
    </>
  );
}
