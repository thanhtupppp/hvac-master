"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  signInWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  sendPasswordResetEmail,
} from "firebase/auth";
import { auth } from "@/lib/firebase";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { Eye, EyeOff, ShieldCheck, Loader2 } from "lucide-react";

// Hoist Google provider to module level to avoid re-initializing on every click
const googleProvider = new GoogleAuthProvider();

// Generic error message to prevent user enumeration attacks
const GENERIC_LOGIN_ERROR = "Email hoặc mật khẩu không đúng.";
const GENERIC_RESET_ERROR =
  "Nếu email tồn tại trong hệ thống, liên kết khôi phục đã được gửi.";

const FIREBASE_ERROR_MAP: Record<string, string> = {
  "auth/user-not-found": GENERIC_LOGIN_ERROR,
  "auth/wrong-password": GENERIC_LOGIN_ERROR,
  "auth/invalid-credential": GENERIC_LOGIN_ERROR,
  "auth/too-many-requests":
    "Tài khoản bị tạm khóa do nhập sai nhiều lần. Vui lòng thử lại sau.",
  "auth/user-disabled": "Tài khoản đã bị vô hiệu hóa.",
  "auth/popup-closed-by-user": "Đăng nhập Google bị hủy.",
  "auth/invalid-email": "Định dạng email không hợp lệ.",
};

function getFirebaseErrorMessage(code: string): string {
  return FIREBASE_ERROR_MAP[code] ?? "Đăng nhập thất bại. Vui lòng thử lại.";
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [isEmailLoading, setIsEmailLoading] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const router = useRouter();
  const { user, loading } = useAuth();

  const isLoading = isEmailLoading || isGoogleLoading;

  useEffect(() => {
    if (!loading && user) {
      router.replace("/");
    }
  }, [user, loading, router]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const err = params.get("error");
    if (err === "unauthorized") {
      setError("Tài khoản của bạn không có quyền truy cập vào trang Admin.");
    } else if (err === "error") {
      setError("Có lỗi xảy ra khi xác thực quyền Admin.");
    }
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setIsEmailLoading(true);

    try {
      await signInWithEmailAndPassword(auth, email, password);
      // AuthContext will handle session persistence and redirect
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? "";
      setError(getFirebaseErrorMessage(code));
    } finally {
      setIsEmailLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setError("");
    setIsGoogleLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
      // AuthContext will handle admin verification and redirect if needed
      // User sees loading spinner at top of page while checking admin status
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code ?? "";
      setError(getFirebaseErrorMessage(code));
      setIsGoogleLoading(false);
    }
  };

  const handleForgotPassword = async () => {
    if (!email) {
      setError(
        "Vui lòng nhập địa chỉ email trước để gửi liên kết khôi phục mật khẩu.",
      );
      return;
    }
    setError("");
    setIsEmailLoading(true);
    try {
      await sendPasswordResetEmail(auth, email);
      setError(GENERIC_RESET_ERROR);
    } catch {
      // Always show generic message to prevent email enumeration
      setError(GENERIC_RESET_ERROR);
    } finally {
      setIsEmailLoading(false);
    }
  };

  // Show loading spinner if auth status is checking or user is already verified and redirecting
  if (loading || user) {
    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-slate-50 dark:bg-slate-900">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-8 w-8 animate-spin text-green-500" />
          <p className="text-sm text-muted-foreground animate-pulse">
            Đang xác thực quyền truy cập...
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="grid lg:grid-cols-2 min-h-screen w-full bg-slate-50 dark:bg-slate-900 transition-colors duration-300">
      {/* Cột trái: HVAC Pro branding - chỉ Desktop */}
      <div className="hidden lg:flex flex-col justify-between p-12 bg-slate-950 text-white relative overflow-hidden">
        <div className="absolute inset-0 opacity-10">
          {/* Lưới SVG quạt gió cách điệu */}
          <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <pattern
                id="grid"
                width="40"
                height="40"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 40 0 L 0 0 0 40"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1"
                />
              </pattern>
            </defs>
            <rect width="100%" height="100%" fill="url(#grid)" />
          </svg>
        </div>

        <div className="z-10 flex items-center gap-3 font-bold text-2xl text-green-500">
          <div className="h-10 w-10 rounded-lg bg-green-500/10 border border-green-500/30 flex items-center justify-center">
            <ShieldCheck className="h-6 w-6 text-green-500" />
          </div>
          <span>HVAC Pro Admin</span>
        </div>

        <div className="z-10 space-y-4">
          <h1 className="text-4xl font-extrabold tracking-tight font-mono">
            Hệ thống Quản trị Tra cứu Kỹ thuật
          </h1>
          <p className="text-slate-400 text-lg max-w-md">
            Công cụ quản lý bài viết hướng dẫn mã lỗi, sơ đồ mạch điện và tài
            liệu sửa chữa điện lạnh đa ngôn ngữ tích hợp AI.
          </p>
        </div>

        <div className="z-10 text-xs text-slate-500">
          © 2026 HVAC Pro. Đã đăng ký bản quyền.
        </div>
      </div>

      {/* Cột phải: Card đăng nhập */}
      <div className="flex items-center justify-center p-8">
        <Card className="w-full max-w-md border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-950/70 backdrop-blur-md shadow-xl transition-all duration-300">
          <CardHeader className="space-y-1">
            <CardTitle className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
              Đăng nhập hệ thống
            </CardTitle>
            <CardDescription className="text-slate-500 dark:text-slate-400">
              Hãy lựa chọn phương thức đăng nhập bên dưới.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Đăng nhập nhanh Google */}
            <Button
              variant="outline"
              className="w-full flex items-center justify-center gap-2 h-10 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-white hover:bg-slate-50 dark:hover:bg-slate-800"
              onClick={handleGoogleLogin}
              disabled={isLoading}
            >
              {isGoogleLoading ? (
                <Loader2 className="h-4 w-4 animate-spin text-slate-500" />
              ) : (
                <svg className="h-5 w-5" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22-.03-.63z"
                    fillRule="evenodd"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                  />
                </svg>
              )}
              <span>
                {isGoogleLoading ? "Đang xử lý..." : "Đăng nhập với Google"}
              </span>
            </Button>

            <div className="relative flex items-center justify-center">
              <div className="absolute inset-0 flex items-center">
                <span className="w-full border-t border-slate-200 dark:border-slate-800" />
              </div>
              <span className="relative px-3 bg-white dark:bg-slate-950 text-xs text-slate-500 uppercase">
                Hoặc bằng email
              </span>
            </div>

            {/* Form Đăng nhập Email */}
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email">Email</Label>
                <Input
                  id="email"
                  placeholder="admin@example.com"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  autoComplete="email"
                  autoFocus
                  className="border-slate-200 dark:border-slate-800 dark:bg-slate-900"
                  disabled={isLoading}
                />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label htmlFor="password">Mật khẩu</Label>
                  <button
                    type="button"
                    onClick={handleForgotPassword}
                    className="text-xs text-green-600 hover:text-green-500 hover:underline bg-transparent border-none cursor-pointer focus:outline-none"
                  >
                    Quên mật khẩu?
                  </button>
                </div>
                <div className="relative">
                  <Input
                    id="password"
                    placeholder="••••••••"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    className="border-slate-200 dark:border-slate-800 dark:bg-slate-900 pr-10"
                    disabled={isLoading}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-300"
                  >
                    {showPassword ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>
              {error && <p className="text-sm text-red-500">{error}</p>}

              <Button
                type="submit"
                className="w-full h-10 mt-2 bg-green-600 hover:bg-green-500 text-white font-semibold transition-colors duration-300"
                disabled={isLoading}
              >
                {isEmailLoading ? "Đang xử lý..." : "Đăng nhập bằng Email"}
              </Button>
            </form>
          </CardContent>
          <CardFooter className="flex justify-center border-t border-slate-100 dark:border-slate-900 py-4">
            <p className="text-xs text-slate-400 dark:text-slate-500 text-center">
              Quyền truy cập hạn chế chỉ dành cho Quản trị viên HVAC Pro.
            </p>
          </CardFooter>
        </Card>
      </div>
    </div>
  );
}
