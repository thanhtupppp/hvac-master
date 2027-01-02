import 'dart:convert';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import '../models/plan.dart';

const _adminApiBase = String.fromEnvironment(
  'ADMIN_API_BASE_URL',
  defaultValue: 'https://admin.1fix.io.vn',
);

const _cdnBase = String.fromEnvironment(
  'CDN_BASE_URL',
  defaultValue: 'https://cdn.1fix.io.vn',
);

/// Manual VietQR + Zalo payment configuration managed from 1Fix Admin.
class PaymentConfig {
  final String bankId;
  final String bankName;
  final String accountNumber;
  final String accountName;
  final String zaloPhone;
  final String transferPrefix;
  final String note;

  const PaymentConfig({
    this.bankId = '',
    this.bankName = '',
    this.accountNumber = '',
    this.accountName = '',
    this.zaloPhone = '',
    this.transferPrefix = '1FIX',
    this.note =
        'Sau khi chuyển khoản, vui lòng chụp màn hình gửi qua Zalo để Admin kích hoạt VIP trong 5 phút.',
  });

  bool get isConfigured =>
      bankId.trim().isNotEmpty && accountNumber.trim().isNotEmpty;

  bool get hasZalo => zaloPhone.trim().isNotEmpty;

  String get zaloUrl {
    final digits = zaloPhone.replaceAll(RegExp(r'[^0-9]'), '');
    return 'https://zalo.me/$digits';
  }

  /// Generates a real PNG VietQR image URL (with CORS `*` for Flutter Web & Android).
  String buildVietQrUrl({required int amountVnd, required String addInfo}) {
    final params = <String, String>{
      'acc': accountNumber.trim(),
      'bank': bankId.trim(),
      if (amountVnd > 0) 'amount': amountVnd.toString(),
      if (addInfo.trim().isNotEmpty) 'des': addInfo.trim(),
      'template': 'compact',
    };
    return Uri.https('qr.sepay.vn', '/img', params).toString();
  }

  factory PaymentConfig.fromJson(Map<String, dynamic> json) {
    return PaymentConfig(
      bankId: (json['bankId'] as String? ?? '').trim(),
      bankName: (json['bankName'] as String? ?? '').trim(),
      accountNumber: (json['accountNumber'] as String? ?? '').trim(),
      accountName: (json['accountName'] as String? ?? '').trim(),
      zaloPhone: (json['zaloPhone'] as String? ?? '').trim(),
      transferPrefix: (json['transferPrefix'] as String? ?? '1FIX').trim(),
      note: (json['note'] as String? ??
              'Sau khi chuyển khoản, vui lòng chụp màn hình gửi qua Zalo để Admin kích hoạt VIP trong 5 phút.')
          .trim(),
    );
  }
}

/// Service for fetching VIP plans and VietQR payment configuration.
class PlansService {
  final http.Client _client = http.Client();

  /// Fetch VietQR payment config from Cloudflare CDN (fallback to Firestore).
  Future<PaymentConfig> getPaymentConfig() async {
    try {
      final uri = Uri.parse(
        '$_cdnBase/data/payment.json?t=${DateTime.now().millisecondsSinceEpoch ~/ 60000}',
      );
      final response = await _client
          .get(uri, headers: {'Accept': 'application/json'})
          .timeout(const Duration(seconds: 8));
      if (response.statusCode == 200) {
        final body = jsonDecode(response.body);
        if (body is Map<String, dynamic>) {
          return PaymentConfig.fromJson(body);
        }
      }
    } catch (e) {
      debugPrint('[PlansService] CDN payment.json fetch failed: $e');
    }

    try {
      final snap = await FirebaseFirestore.instance
          .collection('app_config')
          .doc('payment')
          .get()
          .timeout(const Duration(seconds: 8));
      if (snap.exists && snap.data() != null) {
        return PaymentConfig.fromJson(snap.data()!);
      }
    } catch (e) {
      debugPrint('[PlansService] Firestore payment config fetch failed: $e');
    }

    return const PaymentConfig();
  }

  /// Fetch active VIP plans strictly from Admin API (or Firestore fallback).
  /// Never invents hardcoded plans so Admin and User always stay 100% in sync.
  Future<List<Plan>> getActivePlans() async {
    try {
      final uri = Uri.parse(
        '$_adminApiBase/api/plans/active?t=${DateTime.now().millisecondsSinceEpoch}',
      );
      final response = await _client
          .get(uri, headers: {'Accept': 'application/json'})
          .timeout(const Duration(seconds: 8));

      if (response.statusCode == 200) {
        final body = jsonDecode(response.body);
        if (body is Map<String, dynamic> && body['plans'] is List) {
          final plans = (body['plans'] as List)
              .map((e) => Plan.fromJson(e as Map<String, dynamic>))
              .where((p) => p.isActive)
              .toList()
            ..sort((a, b) => a.sortOrder.compareTo(b.sortOrder));
          return plans;
        }
      }
    } catch (e) {
      debugPrint('[PlansService] Admin active plans fetch failed: $e');
    }

    try {
      final snap = await FirebaseFirestore.instance
          .collection('subscription_plans')
          .where('isActive', isEqualTo: true)
          .get()
          .timeout(const Duration(seconds: 8));
      final plans = snap.docs
          .map((d) => Plan.fromJson({'id': d.id, ...d.data()}))
          .toList()
        ..sort((a, b) => a.sortOrder.compareTo(b.sortOrder));
      return plans;
    } catch (e) {
      debugPrint('[PlansService] Firestore plans fetch failed: $e');
    }

    return const [];
  }

  void dispose() {
    _client.close();
  }
}
