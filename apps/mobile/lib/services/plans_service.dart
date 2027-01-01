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

  /// Generates a dynamic VietQR image URL pre-filled with amount and transfer note.
  String buildVietQrUrl({required int amountVnd, required String addInfo}) {
    final bank = Uri.encodeComponent(bankId.trim());
    final acc = Uri.encodeComponent(accountNumber.trim());
    final params = <String, String>{
      if (amountVnd > 0) 'amount': amountVnd.toString(),
      if (addInfo.trim().isNotEmpty) 'addInfo': addInfo.trim(),
      if (accountName.trim().isNotEmpty) 'accountName': accountName.trim(),
    };
    return Uri.https(
      'img.vietqr.io',
      '/image/$bank-$acc-compact2.png',
      params,
    ).toString();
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

  static const List<Plan> fallbackPlans = [
    Plan(
      id: 'vip_monthly',
      planCode: 'VIP1M',
      name: 'Gói 1 Tháng',
      description: 'Mở khóa toàn bộ mã lỗi & sơ đồ mạch điện',
      priceVND: 49000,
      interval: PlanInterval.monthly,
      durationDays: 30,
      trialDays: 0,
      productId: 'vip_monthly',
      provider: PlanProvider.web,
      features: [
        'Tra cứu không giới hạn mã lỗi & sơ đồ mạch VIP',
        'Xem tài liệu PDF & video hướng dẫn chi tiết',
        'Đồng bộ trên cả Android & iPhone (1fix.io.vn)',
      ],
      isFeatured: false,
      sortOrder: 1,
      isActive: true,
    ),
    Plan(
      id: 'vip_quarterly',
      planCode: 'VIP3M',
      name: 'Gói 3 Tháng',
      description: 'Tiết kiệm hơn cho kỹ thuật viên thường xuyên tra cứu',
      priceVND: 129000,
      interval: PlanInterval.quarterly,
      durationDays: 90,
      trialDays: 0,
      productId: 'vip_quarterly',
      provider: PlanProvider.web,
      features: [
        'Đầy đủ quyền lợi VIP trong 90 ngày',
        'Hỗ trợ ưu tiên qua Zalo kỹ thuật',
        'Đồng bộ trên cả Android & iPhone (1fix.io.vn)',
      ],
      isFeatured: true,
      sortOrder: 2,
      isActive: true,
      badge: 'Phổ biến',
      theme: PlanTheme.gold,
    ),
    Plan(
      id: 'vip_yearly',
      planCode: 'VIP1Y',
      name: 'Gói 1 Năm',
      description: 'Tiết kiệm tối đa — dùng xuyên suốt cả năm',
      priceVND: 399000,
      interval: PlanInterval.yearly,
      durationDays: 365,
      trialDays: 0,
      productId: 'vip_yearly',
      provider: PlanProvider.web,
      features: [
        'Đầy đủ quyền lợi VIP trong 365 ngày',
        'Cập nhật liên tục mã lỗi & sơ đồ đời mới',
        'Đồng bộ trên cả Android & iPhone (1fix.io.vn)',
      ],
      isFeatured: false,
      sortOrder: 3,
      isActive: true,
      badge: 'Tiết kiệm 32%',
    ),
  ];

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

  /// Fetch active VIP plans from Admin API -> Firestore -> fallback defaults.
  Future<List<Plan>> getActivePlans() async {
    try {
      final uri = Uri.parse('$_adminApiBase/api/plans/active');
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
          if (plans.isNotEmpty) return plans;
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
      if (snap.docs.isNotEmpty) {
        final plans = snap.docs
            .map((d) => Plan.fromJson({'id': d.id, ...d.data()}))
            .toList()
          ..sort((a, b) => a.sortOrder.compareTo(b.sortOrder));
        if (plans.isNotEmpty) return plans;
      }
    } catch (e) {
      debugPrint('[PlansService] Firestore plans fetch failed: $e');
    }

    return fallbackPlans;
  }

  void dispose() {
    _client.close();
  }
}
