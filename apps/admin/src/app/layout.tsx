import type { Metadata } from "next";
import { Be_Vietnam_Pro, Fira_Code } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/contexts/AuthContext";
import ThemeWatcher from "@/components/ThemeWatcher";

const beVietnamPro = Be_Vietnam_Pro({
  variable: "--font-sans-main",
  subsets: ["latin", "vietnamese"],
  weight: ["400", "500", "600", "700"],
});

const firaCode = Fira_Code({
  variable: "--font-fira-code",
  subsets: ["latin"],
  weight: ["400", "600"],
});

export const metadata: Metadata = {
  title: "1Fix Admin - Hệ thống Quản trị Tra cứu Kỹ thuật HVAC",
  description:
    "Hệ thống quản trị chuyên nghiệp cho ứng dụng tra cứu kỹ thuật HVAC 1Fix",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="vi"
      className={`${beVietnamPro.variable} ${firaCode.variable} dark h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <ThemeWatcher />
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
