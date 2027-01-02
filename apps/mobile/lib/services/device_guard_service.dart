import 'dart:convert';
import 'dart:math';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

const _adminApiBase = String.fromEnvironment(
  'ADMIN_API_BASE_URL',
  defaultValue: 'https://admin.1fix.io.vn',
);

class DeviceCheckResult {
  final bool allowed;
  final String? reason;
  final String? message;

  const DeviceCheckResult({
    required this.allowed,
    this.reason,
    this.message,
  });

  static const DeviceCheckResult ok = DeviceCheckResult(allowed: true);
}

/// Manages a persistent device identifier (Android + Web PWA) and verifies
/// against 1Fix Admin that the account stays within its 2-device limit.
class DeviceGuardService {
  DeviceGuardService._();

  static const _deviceIdKey = '1fix_persistent_device_id_v1';

  static String _generateDeviceId() {
    final rand = Random.secure();
    final bytes = List<int>.generate(16, (_) => rand.nextInt(256));
    final hex = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    final prefix = kIsWeb ? 'web' : defaultTargetPlatform.name.toLowerCase();
    return '${prefix}_${hex.substring(0, 24)}';
  }

  static Future<String> getOrCreateDeviceId() async {
    final prefs = await SharedPreferences.getInstance();
    final existing = prefs.getString(_deviceIdKey);
    if (existing != null && existing.trim().isNotEmpty) {
      return existing;
    }
    final created = _generateDeviceId();
    await prefs.setString(_deviceIdKey, created);
    return created;
  }

  static String get _platformLabel {
    if (kIsWeb) return 'Web Browser (1fix.io.vn)';
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'Android';
      case TargetPlatform.iOS:
        return 'iOS';
      default:
        return defaultTargetPlatform.name;
    }
  }

  static String get _deviceName {
    if (kIsWeb) return 'Trình duyệt Web';
    switch (defaultTargetPlatform) {
      case TargetPlatform.android:
        return 'Điện thoại Android';
      case TargetPlatform.iOS:
        return 'iPhone / iPad';
      default:
        return defaultTargetPlatform.name;
    }
  }

  /// Registers/verifies this device with the backend.
  /// Fail-open on offline/network error so technicians without signal aren't locked out.
  static Future<DeviceCheckResult> verifyCurrentDevice() async {
    try {
      final user = FirebaseAuth.instance.currentUser;
      if (user == null || user.isAnonymous) return DeviceCheckResult.ok;

      final idToken = await user.getIdToken();
      if (idToken == null || idToken.isEmpty) return DeviceCheckResult.ok;

      final deviceId = await getOrCreateDeviceId();
      final res = await http
          .post(
            Uri.parse('$_adminApiBase/api/devices/check'),
            headers: {
              'Content-Type': 'application/json',
              'Authorization': 'Bearer $idToken',
            },
            body: jsonEncode({
              'deviceId': deviceId,
              'deviceName': _deviceName,
              'platform': _platformLabel,
            }),
          )
          .timeout(const Duration(seconds: 10));

      if (res.statusCode != 200) {
        return DeviceCheckResult.ok;
      }

      final body = jsonDecode(res.body);
      if (body is Map<String, dynamic> && body['allowed'] == false) {
        return DeviceCheckResult(
          allowed: false,
          reason: body['reason'] as String?,
          message: body['message'] as String?,
        );
      }
      return DeviceCheckResult.ok;
    } catch (e) {
      debugPrint('[DeviceGuardService] Check skipped (offline/error): $e');
      return DeviceCheckResult.ok;
    }
  }
}
