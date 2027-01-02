import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/routes/app_routes.dart';
import '../../core/theme/app_colors.dart';
import '../../core/widgets/brand_widgets.dart';
import '../../models/plan.dart';
import '../../providers/user_provider.dart';
import '../../services/plans_service.dart';
import '../../services/zalo_notify_service.dart';

class PaywallScreen extends ConsumerStatefulWidget {
  const PaywallScreen({super.key});

  @override
  ConsumerState<PaywallScreen> createState() => _PaywallScreenState();
}

class _PaywallScreenState extends ConsumerState<PaywallScreen> {
  final PlansService _plansService = PlansService();

  bool _isLoading = true;
  bool _isNotifyingVip = false;
  bool _vipNotified = false;
  List<Plan> _plans = [];
  Plan? _selectedPlan;
  PaymentConfig _paymentConfig = const PaymentConfig();

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  @override
  void dispose() {
    _plansService.dispose();
    super.dispose();
  }

  Future<void> _loadData() async {
    setState(() => _isLoading = true);
    try {
      final results = await Future.wait([
        _plansService.getActivePlans(),
        _plansService.getPaymentConfig(),
      ]);
      if (!mounted) return;
      final plans = results[0] as List<Plan>;
      final config = results[1] as PaymentConfig;

      Plan? defaultPlan;
      if (plans.isNotEmpty) {
        defaultPlan = plans.firstWhere(
          (p) => p.isFeatured,
          orElse: () => plans.first,
        );
      }

      setState(() {
        _plans = plans;
        _selectedPlan = defaultPlan;
        _paymentConfig = config;
        _isLoading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _plans = [];
        _selectedPlan = null;
        _isLoading = false;
      });
    }
  }

  String _buildTransferContent(Plan plan) {
    final user = FirebaseAuth.instance.currentUser;
    final prefix = _paymentConfig.transferPrefix.isNotEmpty
        ? _paymentConfig.transferPrefix
        : '1FIX';
    final planCode = plan.planCode.isNotEmpty
        ? plan.planCode.toUpperCase()
        : plan.periodLabel.toUpperCase();
    final identifier = (user?.email?.isNotEmpty == true)
        ? user!.email!.split('@').first
        : (user?.uid.substring(0, 6).toUpperCase() ?? 'USER');
    return '$prefix $planCode $identifier';
  }

  Future<void> _copyText(String text, String label) async {
    await Clipboard.setData(ClipboardData(text: text));
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text('Đã sao chép $label'),
          duration: const Duration(seconds: 2),
        ),
      );
  }

  Future<void> _notifyTransferCompleted(Plan plan) async {
    if (_isNotifyingVip) return;
    final user = FirebaseAuth.instance.currentUser;
    if (user == null || user.isAnonymous) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Vui lòng đăng nhập tài khoản trước khi báo nâng cấp VIP.'),
        ),
      );
      return;
    }

    setState(() => _isNotifyingVip = true);
    final days = plan.durationDays ??
        switch (plan.interval) {
          PlanInterval.monthly => 30,
          PlanInterval.quarterly => 90,
          PlanInterval.yearly => 365,
          PlanInterval.lifetime => 3650,
        };
    final ok = await ZaloNotifyService.notifyVipRequest(
      planName: plan.name,
      amountVnd: plan.priceVND,
      durationDays: days,
      transferContent: _buildTransferContent(plan),
    );
    if (!mounted) return;
    setState(() {
      _isNotifyingVip = false;
      if (ok) _vipNotified = true;
    });

    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text(
            ok
                ? 'Đã gửi thông báo nâng cấp VIP tới Admin! Tài khoản sẽ được kích hoạt sớm.'
                : 'Không thể gửi thông báo lúc này. Bạn có thể gửi biên lai trực tiếp qua Zalo.',
          ),
        ),
      );
  }

  Future<void> _openZalo() async {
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

  @override
  Widget build(BuildContext context) {
    final user = FirebaseAuth.instance.currentUser;
    final isAnonymous = user == null || user.isAnonymous;
    final isPremium = ref.watch(isPremiumProvider);

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(
        title: const Text('Nâng cấp 1Fix VIP'),
        centerTitle: false,
      ),
      body: _isLoading
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: _loadData,
              child: SingleChildScrollView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 40),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (isPremium) _buildAlreadyVipBanner(),
                    if (isAnonymous) _buildAnonymousNotice(),
                    _buildHeroCard(),
                    const SizedBox(height: 20),
                    const Text(
                      'Chọn gói VIP',
                      style: TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w700,
                        color: AppColors.text,
                      ),
                    ),
                    const SizedBox(height: 12),
                    if (_plans.isEmpty)
                      Container(
                        padding: const EdgeInsets.all(20),
                        decoration: BoxDecoration(
                          color: AppColors.surface,
                          borderRadius: BorderRadius.circular(18),
                          border: Border.all(color: AppColors.elevated),
                        ),
                        child: Column(
                          children: [
                            const Icon(
                              Icons.inventory_2_outlined,
                              size: 40,
                              color: AppColors.textSecondary,
                            ),
                            const SizedBox(height: 10),
                            const Text(
                              'Hiện chưa có gói VIP nào đang mở bán.',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 14,
                                fontWeight: FontWeight.w600,
                                color: AppColors.text,
                              ),
                            ),
                            const SizedBox(height: 6),
                            const Text(
                              'Vui lòng kéo xuống để làm mới hoặc liên hệ Admin qua Zalo để được hỗ trợ nâng cấp.',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 12.5,
                                color: AppColors.textSecondary,
                              ),
                            ),
                            if (_paymentConfig.hasZalo) ...[
                              const SizedBox(height: 14),
                              PrimaryButton(
                                label: 'Liên hệ Admin qua Zalo',
                                trailingIcon: Icons.open_in_new_rounded,
                                onPressed: _openZalo,
                              ),
                            ],
                          ],
                        ),
                      )
                    else
                      ..._plans.map(_buildPlanCard),
                    if (_selectedPlan != null) ...[
                      const SizedBox(height: 20),
                      _buildVietQrSection(_selectedPlan!),
                    ],
                  ],
                ),
              ),
            ),
    );
  }

  Widget _buildAlreadyVipBanner() {
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.success.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.success.withValues(alpha: 0.35)),
      ),
      child: const Row(
        children: [
          Icon(Icons.workspace_premium_rounded, color: AppColors.success),
          SizedBox(width: 12),
          Expanded(
            child: Text(
              'Tài khoản của bạn đang là hội viên VIP. Bạn có thể chuyển khoản để gia hạn thêm bất kỳ lúc nào.',
              style: TextStyle(fontSize: 13, color: AppColors.text),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildAnonymousNotice() {
    return Container(
      margin: const EdgeInsets.only(bottom: 16),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppColors.warning.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: AppColors.warning.withValues(alpha: 0.35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Row(
            children: [
              Icon(Icons.info_outline_rounded, color: AppColors.warning, size: 20),
              SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Bạn đang dùng chế độ Khách',
                  style: TextStyle(
                    fontWeight: FontWeight.w700,
                    fontSize: 14,
                    color: AppColors.text,
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          const Text(
            'Hãy đăng nhập hoặc đăng ký tài khoản bằng Email/Google trước khi nâng cấp để lưu quyền VIP trên cả Android và iPhone.',
            style: TextStyle(fontSize: 12.5, color: AppColors.textSecondary),
          ),
          const SizedBox(height: 10),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton(
              onPressed: () => Navigator.pushNamed(context, AppRoutes.login),
              child: const Text('Đăng nhập ngay'),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildHeroCard() {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppColors.elevated),
      ),
      child: const Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                Icons.workspace_premium_rounded,
                color: AppColors.warning,
                size: 26,
              ),
              SizedBox(width: 10),
              Expanded(
                child: Text(
                  'Quyền lợi 1Fix VIP',
                  style: TextStyle(
                    fontSize: 18,
                    fontWeight: FontWeight.w700,
                    color: AppColors.text,
                  ),
                ),
              ),
            ],
          ),
          SizedBox(height: 12),
          _BenefitRow(text: 'Mở khóa toàn bộ mã lỗi chuyên sâu các hãng'),
          SizedBox(height: 8),
          _BenefitRow(text: 'Xem trọn bộ sơ đồ mạch điện & tài liệu PDF'),
          SizedBox(height: 8),
          _BenefitRow(text: 'Thanh toán trực tiếp VietQR — không qua trung gian'),
          SizedBox(height: 8),
          _BenefitRow(text: '1 tài khoản dùng đồng thời Android & iPhone (1fix.io.vn)'),
        ],
      ),
    );
  }

  Widget _buildPlanCard(Plan plan) {
    final isSelected = _selectedPlan?.id == plan.id;
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: Material(
        color: isSelected
            ? AppColors.primary.withValues(alpha: 0.14)
            : AppColors.surface,
        borderRadius: BorderRadius.circular(18),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: () => setState(() => _selectedPlan = plan),
          child: Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(18),
              border: Border.all(
                color: isSelected ? AppColors.primaryOnDark : AppColors.elevated,
                width: isSelected ? 1.8 : 1,
              ),
            ),
            child: Row(
              children: [
                Icon(
                  isSelected
                      ? Icons.radio_button_checked_rounded
                      : Icons.radio_button_off_rounded,
                  color: isSelected
                      ? AppColors.primaryOnDark
                      : AppColors.textSecondary,
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text(
                              plan.name,
                              style: const TextStyle(
                                fontSize: 15,
                                fontWeight: FontWeight.w700,
                                color: AppColors.text,
                              ),
                            ),
                          ),
                          if (plan.badge != null && plan.badge!.isNotEmpty) ...[
                            const SizedBox(width: 8),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 2,
                              ),
                              decoration: BoxDecoration(
                                color: AppColors.warning.withValues(alpha: 0.18),
                                borderRadius: BorderRadius.circular(999),
                              ),
                              child: Text(
                                plan.badge!,
                                style: const TextStyle(
                                  fontSize: 11,
                                  fontWeight: FontWeight.w700,
                                  color: AppColors.warning,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                      if (plan.description != null &&
                          plan.description!.isNotEmpty) ...[
                        const SizedBox(height: 3),
                        Text(
                          plan.description!,
                          style: const TextStyle(
                            fontSize: 12.5,
                            color: AppColors.textSecondary,
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                Column(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      plan.priceVNDFormatted,
                      style: const TextStyle(
                        fontSize: 16,
                        fontWeight: FontWeight.w800,
                        color: AppColors.primaryOnDark,
                      ),
                    ),
                    Text(
                      '/ ${plan.periodLabel}',
                      style: const TextStyle(
                        fontSize: 11.5,
                        color: AppColors.textSecondary,
                      ),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildVietQrSection(Plan plan) {
    final transferContent = _buildTransferContent(plan);

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(20),
        border: Border.all(color: AppColors.elevated),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Row(
            children: [
              Icon(Icons.qr_code_2_rounded, color: AppColors.primaryOnDark),
              SizedBox(width: 8),
              Text(
                'Thanh toán chuyển khoản VietQR',
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: AppColors.text,
                ),
              ),
            ],
          ),
          const SizedBox(height: 14),
          if (!_paymentConfig.isConfigured) ...[
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: AppColors.bg,
                borderRadius: BorderRadius.circular(14),
                border: Border.all(color: AppColors.elevated),
              ),
              child: const Text(
                'Thông tin tài khoản ngân hàng đang được Admin cập nhật. Vui lòng quay lại sau hoặc liên hệ Zalo hỗ trợ.',
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 13, color: AppColors.textSecondary),
              ),
            ),
          ] else ...[
            Center(
              child: Container(
                padding: const EdgeInsets.all(8),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Image.network(
                  _paymentConfig.buildVietQrUrl(
                    amountVnd: plan.priceVND,
                    addInfo: transferContent,
                  ),
                  width: 240,
                  fit: BoxFit.contain,
                  loadingBuilder: (context, child, loadingProgress) {
                    if (loadingProgress == null) return child;
                    return const SizedBox(
                      width: 240,
                      height: 240,
                      child: Center(child: CircularProgressIndicator()),
                    );
                  },
                  errorBuilder: (_, _, _) => const SizedBox(
                    width: 240,
                    height: 120,
                    child: Center(
                      child: Text(
                        'Không tải được ảnh QR.\nBạn có thể chuyển khoản bằng STK bên dưới.',
                        textAlign: TextAlign.center,
                        style: TextStyle(color: Colors.black87, fontSize: 12),
                      ),
                    ),
                  ),
                ),
              ),
            ),
            const SizedBox(height: 16),
            _InfoCopyRow(
              label: 'Ngân hàng',
              value: _paymentConfig.bankName.isNotEmpty
                  ? _paymentConfig.bankName
                  : _paymentConfig.bankId,
            ),
            _InfoCopyRow(
              label: 'Số tài khoản',
              value: _paymentConfig.accountNumber,
              onCopy: () => _copyText(
                _paymentConfig.accountNumber,
                'số tài khoản',
              ),
            ),
            if (_paymentConfig.accountName.isNotEmpty)
              _InfoCopyRow(
                label: 'Chủ tài khoản',
                value: _paymentConfig.accountName,
              ),
            _InfoCopyRow(
              label: 'Số tiền',
              value: plan.priceVNDFormatted,
              valueColor: AppColors.primaryOnDark,
              onCopy: () => _copyText(plan.priceVND.toString(), 'số tiền'),
            ),
            _InfoCopyRow(
              label: 'Nội dung CK',
              value: transferContent,
              valueColor: AppColors.warning,
              onCopy: () => _copyText(transferContent, 'nội dung chuyển khoản'),
            ),
          ],
          if (_paymentConfig.note.isNotEmpty) ...[
            const SizedBox(height: 12),
            Text(
              _paymentConfig.note,
              style: const TextStyle(
                fontSize: 12.5,
                height: 1.5,
                color: AppColors.textSecondary,
              ),
            ),
          ],
          const SizedBox(height: 18),
          PrimaryButton(
            label: _vipNotified
                ? 'Đã gửi yêu cầu nâng cấp VIP'
                : 'Tôi đã chuyển khoản — Báo Admin duyệt VIP',
            isLoading: _isNotifyingVip,
            trailingIcon: _vipNotified
                ? Icons.check_circle_rounded
                : Icons.notifications_active_rounded,
            onPressed: _vipNotified
                ? null
                : () => _notifyTransferCompleted(plan),
          ),
          if (_paymentConfig.hasZalo) ...[
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: _openZalo,
              icon: const Icon(Icons.open_in_new_rounded, size: 18),
              label: const Text('Gửi ảnh biên lai qua Zalo'),
              style: OutlinedButton.styleFrom(
                foregroundColor: AppColors.primaryOnDark,
                side: const BorderSide(color: AppColors.elevated),
                minimumSize: const Size(double.infinity, 48),
                shape: const StadiumBorder(),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _BenefitRow extends StatelessWidget {
  final String text;
  const _BenefitRow({required this.text});

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const Icon(
          Icons.check_circle_rounded,
          size: 18,
          color: AppColors.primaryOnDark,
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Text(
            text,
            style: const TextStyle(
              fontSize: 13.5,
              color: AppColors.text,
              height: 1.35,
            ),
          ),
        ),
      ],
    );
  }
}

class _InfoCopyRow extends StatelessWidget {
  final String label;
  final String value;
  final Color? valueColor;
  final VoidCallback? onCopy;

  const _InfoCopyRow({
    required this.label,
    required this.value,
    this.valueColor,
    this.onCopy,
  });

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        children: [
          SizedBox(
            width: 104,
            child: Text(
              label,
              style: const TextStyle(
                fontSize: 13,
                color: AppColors.textSecondary,
              ),
            ),
          ),
          Expanded(
            child: Text(
              value,
              style: TextStyle(
                fontSize: 14,
                fontWeight: FontWeight.w700,
                color: valueColor ?? AppColors.text,
              ),
            ),
          ),
          if (onCopy != null)
            IconButton(
              onPressed: onCopy,
              icon: const Icon(
                Icons.copy_rounded,
                size: 18,
                color: AppColors.primaryOnDark,
              ),
              tooltip: 'Sao chép',
              visualDensity: VisualDensity.compact,
            ),
        ],
      ),
    );
  }
}
