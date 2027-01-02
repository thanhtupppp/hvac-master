import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/routes/app_routes.dart';
import '../../core/theme/app_colors.dart';
import '../../core/widgets/brand_widgets.dart';
import '../../services/auth_service.dart';
import '../../services/plans_service.dart';

/// Full-screen blocker shown when an account is locked (e.g., exceeded 2-device limit).
class AccountLockedScreen extends ConsumerStatefulWidget {
  final String? message;

  const AccountLockedScreen({super.key, this.message});

  @override
  ConsumerState<AccountLockedScreen> createState() =>
      _AccountLockedScreenState();
}

class _AccountLockedScreenState extends ConsumerState<AccountLockedScreen> {
  final PlansService _plansService = PlansService();
  PaymentConfig _paymentConfig = const PaymentConfig();
  bool _signingOut = false;

  @override
  void initState() {
    super.initState();
    _loadSupportContact();
  }

  @override
  void dispose() {
    _plansService.dispose();
    super.dispose();
  }

  Future<void> _loadSupportContact() async {
    final cfg = await _plansService.getPaymentConfig();
    if (!mounted) return;
    setState(() => _paymentConfig = cfg);
  }

  Future<void> _openZalo() async {
    if (!_paymentConfig.hasZalo) return;
    final uri = Uri.parse(_paymentConfig.zaloUrl);
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  Future<void> _signOut() async {
    if (_signingOut) return;
    setState(() => _signingOut = true);
    final container = ProviderScope.containerOf(context);
    final navigator = Navigator.of(context);
    await AuthService.signOutAll(container);
    if (!mounted) return;
    navigator.pushNamedAndRemoveUntil(AppRoutes.login, (_) => false);
  }

  @override
  Widget build(BuildContext context) {
    final email = FirebaseAuth.instance.currentUser?.email ?? '';

    return PopScope(
      canPop: false,
      child: Scaffold(
        backgroundColor: AppColors.bg,
        body: SafeArea(
          child: Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(24),
              child: ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 420),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      width: 76,
                      height: 76,
                      decoration: BoxDecoration(
                        color: AppColors.error.withValues(alpha: 0.14),
                        shape: BoxShape.circle,
                        border: Border.all(
                          color: AppColors.error.withValues(alpha: 0.4),
                        ),
                      ),
                      child: const Icon(
                        Icons.lock_person_rounded,
                        color: AppColors.errorText,
                        size: 38,
                      ),
                    ),
                    const SizedBox(height: 20),
                    const Text(
                      'Tài khoản đã bị tạm khóa',
                      textAlign: TextAlign.center,
                      style: TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                        color: AppColors.text,
                      ),
                    ),
                    const SizedBox(height: 10),
                    Container(
                      padding: const EdgeInsets.all(16),
                      decoration: BoxDecoration(
                        color: AppColors.surface,
                        borderRadius: BorderRadius.circular(18),
                        border: Border.all(color: AppColors.elevated),
                      ),
                      child: Column(
                        children: [
                          Text(
                            widget.message ??
                                'Tài khoản của bạn đã vượt quá giới hạn tối đa 2 thiết bị đăng nhập (vi phạm điều khoản sử dụng).',
                            textAlign: TextAlign.center,
                            style: const TextStyle(
                              fontSize: 14,
                              height: 1.5,
                              color: AppColors.text,
                            ),
                          ),
                          if (email.isNotEmpty) ...[
                            const SizedBox(height: 12),
                            Text(
                              'Tài khoản: $email',
                              style: const TextStyle(
                                fontSize: 12.5,
                                color: AppColors.primaryOnDark,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                          const SizedBox(height: 10),
                          const Text(
                            'Vui lòng liên hệ Admin qua Zalo để xác minh và hỗ trợ mở khóa / đặt lại thiết bị.',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 12.5,
                              color: AppColors.textSecondary,
                              height: 1.4,
                            ),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 22),
                    if (_paymentConfig.hasZalo) ...[
                      PrimaryButton(
                        label: 'Liên hệ Admin qua Zalo',
                        trailingIcon: Icons.open_in_new_rounded,
                        onPressed: _openZalo,
                      ),
                      const SizedBox(height: 12),
                    ],
                    OutlinedButton.icon(
                      onPressed: _signingOut ? null : _signOut,
                      icon: const Icon(Icons.logout_rounded, size: 18),
                      label: Text(_signingOut ? 'Đang đăng xuất...' : 'Đăng xuất'),
                      style: OutlinedButton.styleFrom(
                        foregroundColor: AppColors.textSecondary,
                        side: const BorderSide(color: AppColors.elevated),
                        minimumSize: const Size(double.infinity, 50),
                        shape: const StadiumBorder(),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
