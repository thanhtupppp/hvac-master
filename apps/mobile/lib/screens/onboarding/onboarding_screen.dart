import 'package:flutter/material.dart';

import '../../core/routes/app_routes.dart';
import '../../core/theme/app_colors.dart';
import '../../core/widgets/brand_widgets.dart';

class OnboardingScreen extends StatelessWidget {
  const OnboardingScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bg,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: SingleChildScrollView(
              physics: const BouncingScrollPhysics(),
              padding: const EdgeInsets.fromLTRB(24, 20, 24, 96),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const BrandMark(logoSize: 44),
                  const SizedBox(height: 28),
                  Semantics(
                    header: true,
                    child: const Text(
                      'Tra cứu & sửa chữa\nHVAC chuyên nghiệp',
                      style: TextStyle(
                        color: AppColors.text,
                        fontSize: 34,
                        fontWeight: FontWeight.w700,
                        height: 1.2,
                        letterSpacing: -0.5,
                      ),
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Text(
                    'Mã lỗi theo hãng, sơ đồ mạch điện và bộ công cụ tính toán kỹ thuật ngay trên điện thoại.',
                    style: TextStyle(
                      color: AppColors.textSecondary,
                      fontSize: 15,
                      height: 1.5,
                    ),
                  ),
                  const SizedBox(height: 28),
                  const _FeatureListCard(
                    icon: Icons.search_rounded,
                    iconBg: AppColors.catBlue,
                    title: 'Tra cứu mã lỗi nhanh',
                    subtitle: 'Tìm theo hãng, loại máy và nguyên nhân tức thì',
                  ),
                  const SizedBox(height: 16),
                  const _FeatureListCard(
                    icon: Icons.account_tree_outlined,
                    iconBg: AppColors.catOrange,
                    title: 'Sơ đồ & hướng dẫn chi tiết',
                    subtitle:
                        'Từng bước kiểm tra rõ ràng, dễ làm tại công trình',
                  ),
                  const SizedBox(height: 16),
                  const _FeatureListCard(
                    icon: Icons.calculate_outlined,
                    iconBg: AppColors.success,
                    title: 'Bộ công cụ kỹ sư HVAC',
                    subtitle:
                        'Tính ống gió, lưu lượng, áp suất và nhiệt độ bão hòa',
                  ),
                  const SizedBox(height: 32),
                  PrimaryButton(
                    label: 'Bắt đầu ngay',
                    trailingIcon: Icons.arrow_forward_rounded,
                    onPressed: () {
                      Navigator.pushReplacementNamed(context, AppRoutes.login);
                    },
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _FeatureListCard extends StatelessWidget {
  final IconData icon;
  final Color iconBg;
  final String title;
  final String subtitle;

  const _FeatureListCard({
    required this.icon,
    required this.iconBg,
    required this.title,
    required this.subtitle,
  });

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(
        children: [
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(
              color: iconBg.withValues(alpha: 0.16),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Icon(icon, color: iconBg, size: 24),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  title,
                  style: const TextStyle(
                    color: AppColors.text,
                    fontSize: 16,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  subtitle,
                  style: const TextStyle(
                    color: AppColors.textSecondary,
                    fontSize: 13,
                    fontWeight: FontWeight.w400,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
