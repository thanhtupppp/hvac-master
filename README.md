# 1Fix (`1fix.io.vn`)

Ứng dụng tra cứu mã lỗi, sơ đồ mạch điện, tài liệu sửa chữa và bộ công cụ tính toán kỹ thuật HVAC (Android APK trực tiếp + iPhone/Desktop Web App PWA tại `https://1fix.io.vn`).

## Cấu trúc dự án

- `apps/mobile` — Ứng dụng Flutter (Android + Web PWA cho iPhone/Desktop)
- `apps/admin` — Web quản trị Next.js (đăng bài viết, quản lý hãng/danh mục, user, VIP)

## Kiến trúc Hybrid: Google Firebase + Cloudflare

| Subdomain / Dịch vụ | Nền tảng | Vai trò |
| :--- | :--- | :--- |
| **`1fix.io.vn`** | Cloudflare Pages | Flutter Web App (PWA) cho iPhone (Safari → Thêm vào Màn hình chính) & máy tính |
| **`cdn.1fix.io.vn`** | Cloudflare R2 | Ảnh, sơ đồ mạch, PDF, `catalog.json`, file `.apk` Android (10 GB free, 0đ băng thông) |
| **`admin.1fix.io.vn`** | Cloudflare Pages / Vercel | Web quản trị `apps/admin` |
| **Firebase (`hvac-master-33635`)** | Auth + Firestore + FCM | Đăng nhập (Email / Google / Guest), dữ liệu user (`users`, `bookmarks`, `payments`), Push Notification Android |

---

## Kế hoạch triển khai 4 giai đoạn

### Giai đoạn 1: Cloudflare R2 (`cdn.1fix.io.vn`) & Upload Media trong Admin
**Trên Cloudflare Dashboard:**
- [x] Tạo R2 bucket `hvac-media` (region *Asia-Pacific*).
- [x] Gắn Custom Domain **`cdn.1fix.io.vn`** vào bucket `hvac-media`.
- [x] Cấu hình CORS Policy cho phép `https://1fix.io.vn`, `https://admin.1fix.io.vn`, `http://localhost:*` (`GET`, `HEAD`).
- [x] Tạo R2 API Token (quyền *Object Read & Write* cho `hvac-media`) và lưu vào `apps/admin/.env.local`:
  - `R2_ACCOUNT_ID`
  - `R2_ACCESS_KEY_ID`
  - `R2_SECRET_ACCESS_KEY`
  - `R2_BUCKET_NAME=hvac-media`
  - `R2_PUBLIC_URL=https://cdn.1fix.io.vn`

**Trong code (`apps/admin`):**
- [x] Cài `@aws-sdk/client-s3` và tạo API route `/api/upload-r2` (xác thực admin, giới hạn dung lượng & định dạng ảnh/PDF/video) + helper `src/lib/r2.ts`.
- [x] Nối upload ảnh bìa, ảnh sơ đồ, file PDF và video trong `apps/admin/src/app/(dashboard)/editor/page.tsx` lên `cdn.1fix.io.vn` (qua `useR2Upload` + `next.config.ts`).

### Giai đoạn 2: Xuất `catalog.json` lên R2 (Giảm ~95% Firestore reads + Đọc Offline)
- [x] Tạo API route `/api/publish-catalog` trong `apps/admin`: xuất danh sách `brands` + `articles` ra `cdn.1fix.io.vn/data/catalog.json` (`Cache-Control: public, max-age=300`).
- [x] Tự động đồng bộ CDN khi admin lưu/sửa bài viết trong `editor/page.tsx` (qua `src/lib/publish-catalog.ts`).
- [x] Cập nhật `apps/mobile/lib/providers/article_provider.dart` + `services/catalog_service.dart` đọc `catalog.json` từ `cdn.1fix.io.vn` kèm cache cục bộ (`SharedPreferences`, offline-first) và fallback sang Firestore.

### Giai đoạn 3: Đưa `apps/mobile` lên Web App PWA tại `https://1fix.io.vn` (cho iPhone)
**Trong code (`apps/mobile`):**
- [x] Bọc `kIsWeb` an toàn cho các plugin chỉ chạy trên mobile:
  - `local_auth` (`app_lock_gate.dart`, `login_screen.dart`, `settings_tab.dart`)
  - `purchases_flutter` (`revenuecat_service.dart` — Web đọc `isPremium` từ Firestore)
  - `firebase_messaging` (`fcm_service.dart`)
  - `flutter_cached_pdfview` (`pdf_viewer_screen.dart` — Web mở PDF trực tiếp qua `url_launcher`)
  - `dart:ffi` (`thermodynamics.dart` → conditional export `thermodynamics_stub.dart` / `thermodynamics_native.dart`)
- [x] Cấu hình PWA chuẩn iOS trong `apps/mobile/web/index.html` & `web/manifest.json`:
  - `apple-mobile-web-app-capable`, `theme-color: #181A20`, icon PWA từ `assets/images/logo.png`.
  - `<meta name="google-signin-client_id" content="83956364380-qir0jaga67101vi6qfoqt434ms9qq1q2.apps.googleusercontent.com">`
- [x] Kiểm tra `flutter build web --release --no-wasm-dry-run` → `√ Built build\web`.

**Trên Firebase, Google Cloud & Cloudflare Pages:**
- [x] Thêm `1fix.io.vn` vào **Firebase Console → Authentication → Settings → Authorized domains**.
- [x] Thêm `https://1fix.io.vn` vào **Authorized JavaScript origins** của Web OAuth Client trên Google Cloud Console.
- [x] Deploy `apps/mobile/build/web` lên **Cloudflare Pages** và gắn Custom Domain **`1fix.io.vn`**.
- [ ] Kiểm tra mở `https://1fix.io.vn` trên iPhone Safari → Thêm vào Màn hình chính.

### Giai đoạn 4: Phân phối APK Android, Tự báo cập nhật & GitHub Actions Auto-Deploy
- [x] Tạo mẫu `docs/releases-latest.example.json` cho `cdn.1fix.io.vn/releases/latest.json` (`versionCode`, `versionName`, `apkUrl`, `changelog`, `forceUpdate`).
- [x] Thêm `AppUpdateService` (`apps/mobile/lib/services/app_update_service.dart`) kiểm tra cập nhật nhẹ trên Android (bỏ qua trên Web) + Dialog tải APK trực tiếp.
- [x] Thêm nút **"Tải ứng dụng Android (.apk)"** trong `SettingsTab` trên bản Web.
- [x] Tạo GitHub Actions `.github/workflows/deploy-web.yml` tự động build & deploy Flutter Web lên Cloudflare Pages (`hvac-pro-web` → `1fix.io.vn`) khi push lên `main`.
- [ ] Thêm 2 GitHub Secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) trong **GitHub Repo → Settings → Secrets and variables → Actions**.
- [ ] Upload `releases/latest.json` + `releases/1fix-latest.apk` lên R2 `hvac-media` mỗi khi ra bản Android mới.
- [ ] Gắn domain **`admin.1fix.io.vn`** cho web quản trị.
