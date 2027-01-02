import 'package:easy_localization/easy_localization.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:local_auth/local_auth.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/routes/app_routes.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/widgets/app_lock_gate.dart';
import '../../../providers/user_provider.dart';
import '../../../services/app_update_service.dart';
import '../../../services/auth_service.dart';
import '../../../services/plans_service.dart';

class SettingsTab extends ConsumerStatefulWidget {
  const SettingsTab({super.key});

  @override
  ConsumerState<SettingsTab> createState() => _SettingsTabState();
}

class _SettingsTabState extends ConsumerState<SettingsTab> {
  final _storage = const FlutterSecureStorage();
  final _localAuth = LocalAuthentication();
  final _plansService = PlansService();

  bool _canCheckBiometrics = false;
  bool _isTogglingBiometric = false;
  bool _isSigningOut = false;
  PaymentConfig _paymentConfig = const PaymentConfig();

  @override
  void initState() {
    super.initState();
    _loadBiometricSupport();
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

  Future<void> _openZaloSupport() async {
    if (!_paymentConfig.hasZalo) return;
    final uri = Uri.parse(_paymentConfig.zaloUrl);
    if (!await launchUrl(uri, mode: LaunchMode.externalApplication)) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('Không thể mở Zalo (${_paymentConfig.zaloPhone}).'),
        ),
      );
    }
  }

  Future<void> _loadBiometricSupport() async {
    if (kIsWeb) return;
    try {
      final canCheck =
          await _localAuth.canCheckBiometrics ||
          await _localAuth.isDeviceSupported();
      if (!mounted) return;
      setState(() => _canCheckBiometrics = canCheck);
    } catch (e) {
      debugPrint('Load biometric support error: $e');
    }
  }

  Future<void> _toggleBiometric(bool value) async {
    if (_isTogglingBiometric) return;
    final user = FirebaseAuth.instance.currentUser;
    if (user == null || user.isAnonymous) return;

    _isTogglingBiometric = true;
    final key = AuthService.biometricKey(user.uid);
    try {
      if (value) {
        final didAuthenticate = await _localAuth.authenticate(
          localizedReason: 'home.biometricEnableReason'.tr(),
          options: const AuthenticationOptions(
            biometricOnly: false,
            stickyAuth: true,
          ),
        );
        if (didAuthenticate) {
          await _storage.write(key: key, value: 'true');
          if (mounted) {
            ref.read(appLockEnabledProvider.notifier).setEnabled(true);
          }
        }
      } else {
        await _storage.delete(key: key);
        if (mounted) {
          ref.read(appLockEnabledProvider.notifier).setEnabled(false);
        }
      }
    } on PlatformException catch (e) {
      debugPrint('Toggle biometric PlatformException: ${e.code}');
      if (mounted && (e.code == 'NotEnrolled' || e.code == 'PasscodeNotSet')) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Thiết bị chưa cài vân tay hoặc mã khóa màn hình trong Cài đặt hệ thống.',
            ),
          ),
        );
      }
    } catch (e) {
      debugPrint('Toggle biometric error: $e');
    } finally {
      _isTogglingBiometric = false;
    }
  }

  Future<void> _handleSignOut() async {
    if (_isSigningOut) return;
    _isSigningOut = true;
    final container = ProviderScope.containerOf(context);
    ScaffoldMessenger.maybeOf(context)?.clearSnackBars();
    try {
      await AuthService.signOutAll(container);
      if (!mounted) return;
      Navigator.pushNamedAndRemoveUntil(
        context,
        AppRoutes.login,
        (route) => false,
      );
    } finally {
      _isSigningOut = false;
    }
  }

  String _initialsFromName(String name) {
    final trimmed = name.trim();
    if (trimmed.isEmpty) return '?';
    return trimmed.characters.take(2).toString().toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final userAsync = ref.watch(userProfileProvider);
    final authUser =
        ref.watch(authUserProvider).asData?.value ??
        FirebaseAuth.instance.currentUser;
    final isAnon = authUser?.isAnonymous ?? true;

    return userAsync.when(
      data: (userModel) {
        if (userModel == null) {
          return Center(
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text(
                    'settings.pleaseLogin'.tr(),
                    style: const TextStyle(
                      color: AppColors.textSecondary,
                      fontSize: 15,
                    ),
                  ),
                  const SizedBox(height: 20),
                  SizedBox(
                    width: double.infinity,
                    height: 56,
                    child: ElevatedButton.icon(
                      icon: const Icon(Icons.login_rounded, size: 20),
                      label: Text('nav.login'.tr()),
                      onPressed: () =>
                          Navigator.pushNamed(context, AppRoutes.login),
                    ),
                  ),
                ],
              ),
            ),
          );
        }

        final displayName = userModel.displayName.trim().isNotEmpty
            ? userModel.displayName.trim()
            : 'home.techDefaultName'.tr();
        final avatarText = _initialsFromName(displayName);

        return CustomScrollView(
          physics: const BouncingScrollPhysics(),
          slivers: [
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(24, 24, 24, 16),
                child: Text(
                  'common.settings'.tr(),
                  style: const TextStyle(
                    color: AppColors.text,
                    fontSize: 28,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
            ),
            SliverToBoxAdapter(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 24),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    // Mini Profile Card
                    Material(
                      color: AppColors.surface,
                      borderRadius: BorderRadius.circular(20),
                      child: InkWell(
                        onTap: () =>
                            Navigator.pushNamed(context, AppRoutes.profile),
                        borderRadius: BorderRadius.circular(20),
                        child: Container(
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(20),
                            border: userModel.isPremium
                                ? Border.all(
                                    color: AppColors.warning.withValues(
                                      alpha: 0.4,
                                    ),
                                    width: 1.5,
                                  )
                                : null,
                          ),
                          child: Row(
                            children: [
                              Container(
                                width: 56,
                                height: 56,
                                decoration: BoxDecoration(
                                  shape: BoxShape.circle,
                                  color: AppColors.primarySoft,
                                  border: Border.all(
                                    color: AppColors.primary.withValues(
                                      alpha: 0.4,
                                    ),
                                    width: 1.5,
                                  ),
                                ),
                                child: Center(
                                  child: Text(
                                    avatarText,
                                    style: const TextStyle(
                                      color: AppColors.primaryOnDark,
                                      fontWeight: FontWeight.w700,
                                      fontSize: 18,
                                    ),
                                  ),
                                ),
                              ),
                              const SizedBox(width: 16),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Row(
                                      children: [
                                        Expanded(
                                          child: Text(
                                            displayName,
                                            style: const TextStyle(
                                              color: AppColors.text,
                                              fontSize: 16,
                                              fontWeight: FontWeight.w600,
                                            ),
                                            maxLines: 1,
                                            overflow: TextOverflow.ellipsis,
                                          ),
                                        ),
                                        if (userModel.isPremium) ...[
                                          const SizedBox(width: 8),
                                          Container(
                                            padding: const EdgeInsets.symmetric(
                                              horizontal: 8,
                                              vertical: 3,
                                            ),
                                            decoration: BoxDecoration(
                                              color: AppColors.warning,
                                              borderRadius:
                                                  BorderRadius.circular(999),
                                            ),
                                            child: const Row(
                                              mainAxisSize: MainAxisSize.min,
                                              children: [
                                                Icon(
                                                  Icons.stars_rounded,
                                                  color: Colors.black,
                                                  size: 11,
                                                ),
                                                SizedBox(width: 3),
                                                Text(
                                                  'VIP',
                                                  style: TextStyle(
                                                    color: Colors.black,
                                                    fontSize: 10,
                                                    fontWeight: FontWeight.w700,
                                                  ),
                                                ),
                                              ],
                                            ),
                                          ),
                                        ],
                                      ],
                                    ),
                                    const SizedBox(height: 4),
                                    Text(
                                      userModel.email,
                                      style: const TextStyle(
                                        color: AppColors.textSecondary,
                                        fontSize: 13,
                                      ),
                                      maxLines: 1,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                    const SizedBox(height: 6),
                                    Text(
                                      'home.personalInfoCta'.tr(),
                                      style: const TextStyle(
                                        color: AppColors.primaryOnDark,
                                        fontSize: 12,
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              const Icon(
                                Icons.chevron_right_rounded,
                                color: AppColors.textSecondary,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),

                    const SizedBox(height: 16),

                    // VIP Membership / Upgrade Card
                    Material(
                      color: AppColors.surface,
                      borderRadius: BorderRadius.circular(18),
                      clipBehavior: Clip.antiAlias,
                      child: InkWell(
                        onTap: () => Navigator.pushNamed(
                          context,
                          userModel.isPremium
                              ? AppRoutes.subscription
                              : AppRoutes.paywall,
                        ),
                        child: Container(
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            borderRadius: BorderRadius.circular(18),
                            border: Border.all(
                              color: AppColors.warning.withValues(
                                alpha: userModel.isPremium ? 0.35 : 0.5,
                              ),
                            ),
                            gradient: userModel.isPremium
                                ? null
                                : LinearGradient(
                                    colors: [
                                      AppColors.warning.withValues(alpha: 0.14),
                                      AppColors.primary.withValues(alpha: 0.10),
                                    ],
                                    begin: Alignment.topLeft,
                                    end: Alignment.bottomRight,
                                  ),
                          ),
                          child: Row(
                            children: [
                              Container(
                                width: 44,
                                height: 44,
                                decoration: BoxDecoration(
                                  color: AppColors.warning.withValues(
                                    alpha: 0.18,
                                  ),
                                  borderRadius: BorderRadius.circular(12),
                                ),
                                child: const Icon(
                                  Icons.workspace_premium_rounded,
                                  color: AppColors.warning,
                                  size: 24,
                                ),
                              ),
                              const SizedBox(width: 14),
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      userModel.isPremium
                                          ? 'Gói hội viên 1Fix VIP'
                                          : 'Nâng cấp tài khoản 1Fix VIP',
                                      style: const TextStyle(
                                        color: AppColors.text,
                                        fontSize: 15,
                                        fontWeight: FontWeight.w700,
                                      ),
                                    ),
                                    const SizedBox(height: 3),
                                    Text(
                                      userModel.isPremium
                                          ? 'Xem hạn sử dụng & gia hạn qua VietQR'
                                          : 'Thanh toán VietQR • Mở khóa toàn bộ mã lỗi & PDF',
                                      style: const TextStyle(
                                        color: AppColors.textSecondary,
                                        fontSize: 12.5,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              const SizedBox(width: 8),
                              const Icon(
                                Icons.chevron_right_rounded,
                                color: AppColors.warning,
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),

                    if (!isAnon) ...[
                      const SizedBox(height: 28),
                      Text(
                        'home.securitySection'.tr(),
                        style: const TextStyle(
                          color: AppColors.textSecondary,
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Container(
                        padding: const EdgeInsets.all(16),
                        decoration: BoxDecoration(
                          color: AppColors.surface,
                          borderRadius: BorderRadius.circular(20),
                        ),
                        child: Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Expanded(
                              child: Row(
                                children: [
                                  Container(
                                    width: 40,
                                    height: 40,
                                    decoration: BoxDecoration(
                                      color: AppColors.primarySoft,
                                      borderRadius: BorderRadius.circular(12),
                                    ),
                                    child: const Icon(
                                      Icons.fingerprint_rounded,
                                      color: AppColors.primaryOnDark,
                                      size: 22,
                                    ),
                                  ),
                                  const SizedBox(width: 14),
                                  Expanded(
                                    child: Text(
                                      'home.fingerprintLogin'.tr(),
                                      style: const TextStyle(
                                        color: AppColors.text,
                                        fontSize: 15,
                                        fontWeight: FontWeight.w500,
                                      ),
                                    ),
                                  ),
                                ],
                              ),
                            ),
                            _canCheckBiometrics
                                ? Switch(
                                    value: ref.watch(appLockEnabledProvider),
                                    onChanged: _toggleBiometric,
                                  )
                                : Text(
                                    'home.notSupported'.tr(),
                                    style: const TextStyle(
                                      color: AppColors.textSecondary,
                                      fontSize: 12,
                                    ),
                                  ),
                          ],
                        ),
                      ),
                    ],

                    if (_paymentConfig.hasZalo) ...[
                      const SizedBox(height: 24),
                      const Text(
                        'Hỗ trợ & Liên hệ',
                        style: TextStyle(
                          color: AppColors.textSecondary,
                          fontSize: 12,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Material(
                        color: AppColors.surface,
                        borderRadius: BorderRadius.circular(20),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(20),
                          onTap: _openZaloSupport,
                          child: Padding(
                            padding: const EdgeInsets.all(16),
                            child: Row(
                              children: [
                                Container(
                                  width: 44,
                                  height: 44,
                                  decoration: BoxDecoration(
                                    color: AppColors.primarySoft,
                                    borderRadius: BorderRadius.circular(14),
                                  ),
                                  child: const Icon(
                                    Icons.support_agent_rounded,
                                    color: AppColors.primaryOnDark,
                                    size: 24,
                                  ),
                                ),
                                const SizedBox(width: 14),
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      const Text(
                                        'Liên hệ Admin qua Zalo',
                                        style: TextStyle(
                                          color: AppColors.text,
                                          fontSize: 15,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                      const SizedBox(height: 2),
                                      Text(
                                        'Zalo ${_paymentConfig.zaloPhone} • Hỗ trợ VIP & báo lỗi',
                                        style: const TextStyle(
                                          color: AppColors.textSecondary,
                                          fontSize: 12,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const Icon(
                                  Icons.open_in_new_rounded,
                                  color: AppColors.primaryOnDark,
                                  size: 20,
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ],

                    if (kIsWeb) ...[
                      const SizedBox(height: 24),
                      Material(
                        color: AppColors.surface,
                        borderRadius: BorderRadius.circular(20),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(20),
                          onTap: () {
                            launchUrl(
                              Uri.parse(AppUpdateService.defaultApkUrl),
                              mode: LaunchMode.externalApplication,
                            );
                          },
                          child: Padding(
                            padding: const EdgeInsets.all(16),
                            child: Row(
                              children: [
                                Container(
                                  width: 44,
                                  height: 44,
                                  decoration: BoxDecoration(
                                    color: AppColors.success.withValues(
                                      alpha: 0.16,
                                    ),
                                    borderRadius: BorderRadius.circular(14),
                                  ),
                                  child: const Icon(
                                    Icons.android_rounded,
                                    color: AppColors.success,
                                    size: 24,
                                  ),
                                ),
                                const SizedBox(width: 14),
                                const Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'Tải ứng dụng Android (.apk)',
                                        style: TextStyle(
                                          color: AppColors.text,
                                          fontSize: 15,
                                          fontWeight: FontWeight.w600,
                                        ),
                                      ),
                                      SizedBox(height: 2),
                                      Text(
                                        'Cài trực tiếp từ cdn.1fix.io.vn',
                                        style: TextStyle(
                                          color: AppColors.textSecondary,
                                          fontSize: 12,
                                        ),
                                      ),
                                    ],
                                  ),
                                ),
                                const Icon(
                                  Icons.download_rounded,
                                  color: AppColors.primaryOnDark,
                                  size: 22,
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ],

                    const SizedBox(height: 32),

                    if (isAnon)
                      SizedBox(
                        width: double.infinity,
                        height: 56,
                        child: ElevatedButton.icon(
                          icon: const Icon(Icons.person_add_rounded, size: 20),
                          label: Text('nav.login'.tr()),
                          onPressed: () =>
                              Navigator.pushNamed(context, AppRoutes.register),
                        ),
                      )
                    else
                      SizedBox(
                        width: double.infinity,
                        height: 56,
                        child: ElevatedButton(
                          style: ElevatedButton.styleFrom(
                            backgroundColor: AppColors.error.withValues(
                              alpha: 0.14,
                            ),
                            foregroundColor: AppColors.error,
                            elevation: 0,
                            side: BorderSide(
                              color: AppColors.error.withValues(alpha: 0.4),
                            ),
                            shape: const StadiumBorder(),
                          ),
                          onPressed: _handleSignOut,
                          child: Text(
                            'nav.logout'.tr(),
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                      ),
                    const SizedBox(height: 32),
                  ],
                ),
              ),
            ),
          ],
        );
      },
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (err, _) => Center(
        child: Text(
          'error.genericWithErr'.tr(namedArgs: {'err': err.toString()}),
          style: const TextStyle(color: AppColors.errorText),
        ),
      ),
    );
  }
}
