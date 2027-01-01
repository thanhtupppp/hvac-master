import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:package_info_plus/package_info_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../core/theme/app_colors.dart';
import '../core/widgets/brand_widgets.dart';

class AppReleaseInfo {
  final int versionCode;
  final String versionName;
  final String apkUrl;
  final String changelog;
  final bool forceUpdate;

  const AppReleaseInfo({
    required this.versionCode,
    required this.versionName,
    required this.apkUrl,
    required this.changelog,
    required this.forceUpdate,
  });

  static AppReleaseInfo? tryParse(String rawJson) {
    try {
      final decoded = jsonDecode(rawJson);
      if (decoded is! Map<String, dynamic>) return null;

      final versionCode = (decoded['versionCode'] as num?)?.toInt();
      final versionName = (decoded['versionName'] as String?)?.trim() ?? '';
      final apkUrl = (decoded['apkUrl'] as String?)?.trim() ?? '';
      if (versionCode == null || apkUrl.isEmpty) return null;

      return AppReleaseInfo(
        versionCode: versionCode,
        versionName: versionName.isNotEmpty ? versionName : '$versionCode',
        apkUrl: apkUrl,
        changelog: (decoded['changelog'] as String?)?.trim() ?? '',
        forceUpdate: decoded['forceUpdate'] == true,
      );
    } catch (e) {
      debugPrint('AppReleaseInfo parse error: $e');
      return null;
    }
  }
}

/// Checks `https://cdn.1fix.io.vn/releases/latest.json` on Android devices
/// distributed outside Google Play and prompts the user to download the new APK.
class AppUpdateService {
  AppUpdateService._();

  static const latestJsonUrl = 'https://cdn.1fix.io.vn/releases/latest.json';
  static const defaultApkUrl =
      'https://cdn.1fix.io.vn/releases/1fix-latest.apk';

  static bool _checkedThisSession = false;

  static Future<void> checkForUpdate(BuildContext context) async {
    if (_checkedThisSession) return;
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    _checkedThisSession = true;

    try {
      final info = await PackageInfo.fromPlatform();
      final currentCode = int.tryParse(info.buildNumber) ?? 0;

      final res = await http
          .get(Uri.parse(latestJsonUrl))
          .timeout(const Duration(seconds: 5));

      if (res.statusCode != 200 || res.body.isEmpty) return;

      final release = AppReleaseInfo.tryParse(utf8.decode(res.bodyBytes));
      if (release == null || release.versionCode <= currentCode) return;

      if (!context.mounted) return;
      await _showUpdateDialog(context, release);
    } catch (e) {
      debugPrint('AppUpdateService check skipped: $e');
    }
  }

  static Future<void> _showUpdateDialog(
    BuildContext context,
    AppReleaseInfo release,
  ) async {
    await showDialog<void>(
      context: context,
      barrierDismissible: !release.forceUpdate,
      builder: (ctx) => PopScope(
        canPop: !release.forceUpdate,
        child: Dialog(
          backgroundColor: AppColors.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(32),
          ),
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 84,
                  height: 84,
                  decoration: const BoxDecoration(
                    shape: BoxShape.circle,
                    color: AppColors.primarySoft,
                  ),
                  child: const Icon(
                    Icons.system_update_rounded,
                    color: AppColors.primaryOnDark,
                    size: 40,
                  ),
                ),
                const SizedBox(height: 20),
                Text(
                  'Cập nhật 1Fix v${release.versionName}',
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: AppColors.text,
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 10),
                Text(
                  release.changelog.isNotEmpty
                      ? release.changelog
                      : 'Đã có phiên bản mới với nhiều cải tiến và sửa lỗi.',
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: AppColors.textSecondary,
                    fontSize: 14,
                    height: 1.5,
                  ),
                ),
                const SizedBox(height: 24),
                PrimaryButton(
                  label: 'Tải bản cập nhật',
                  trailingIcon: Icons.download_rounded,
                  onPressed: () async {
                    final uri = Uri.tryParse(release.apkUrl);
                    if (uri != null) {
                      await launchUrl(
                        uri,
                        mode: LaunchMode.externalApplication,
                      );
                    }
                    if (!release.forceUpdate && ctx.mounted) {
                      Navigator.pop(ctx);
                    }
                  },
                ),
                if (!release.forceUpdate) ...[
                  const SizedBox(height: 8),
                  TextButton(
                    onPressed: () => Navigator.pop(ctx),
                    child: const Text('Để sau'),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
