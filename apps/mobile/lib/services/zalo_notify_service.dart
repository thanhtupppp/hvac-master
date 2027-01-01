import 'dart:convert';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

const _adminApiBase = String.fromEnvironment(
  'ADMIN_API_BASE_URL',
  defaultValue: 'https://admin.1fix.io.vn',
);

/// Sends lightweight event notifications (new user, VIP upgrade request)
/// to 1Fix Admin backend, which forwards them to the configured Zalo Bot.
class ZaloNotifyService {
  ZaloNotifyService._();

  static String get _platformLabel {
    if (kIsWeb) return 'Web PWA (1fix.io.vn)';
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'Android';
      case TargetPlatform.iOS:
        return 'iOS';
      default:
        return defaultTargetPlatform.name;
    }
  }

  static Future<bool> notifyNewUser() async {
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null || user.isAnonymous) return false;
      final idToken = await user.getIdToken();
      if (idToken == null || idToken.isEmpty) return false;

      final res = await http
          .post(
            Uri.parse('$_adminApiBase/api/notify/zalo'),
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer $idToken',
            },
            body: jsonEncode({
              'event': 'new_user',
              'platform': _platformLabel,
            }),
          )
          .timeout(const Duration(seconds: 8));
      return res.statusCode == 200;
    } catch (e) {
      debugPrint('[ZaloNotifyService] notifyNewUser error: $e');
      return false;
    }
  }

  static Future<bool> notifyVipRequest({
    required String planName,
    required int amountVnd,
    required int durationDays,
    required String transferContent,
  }) async {
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null) return false;
      final idToken = await user.getIdToken();
      if (idToken == null || idToken.isEmpty) return false;

      final res = await http
          .post(
            Uri.parse('$_adminApiBase/api/notify/zalo'),
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer $idToken',
            },
            body: jsonEncode({
              'event': 'vip_request',
              'platform': _platformLabel,
              'planName': planName,
              'amountVnd': amountVnd,
              'durationDays': durationDays,
              'transferContent': transferContent,
            }),
          )
          .timeout(const Duration(seconds: 10));
      return res.statusCode == 200;
    } catch (e) {
      debugPrint('[ZaloNotifyService] notifyVipRequest error: $e');
      return false;
    }
  }
}
