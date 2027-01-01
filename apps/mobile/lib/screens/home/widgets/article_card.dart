import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/utils/category_utils.dart';

/// High-contrast VIP badge following the HVAC Pro UI Design System.
class PremiumBadge extends StatelessWidget {
  const PremiumBadge({super.key});

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: AppColors.warning,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        'home.vipBadge'.tr(),
        style: const TextStyle(
          color: Colors.black,
          fontSize: 10,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }
}

/// Shared List Card for articles across Search, Bookmarks, and History tabs.
class ArticleCard extends StatelessWidget {
  final String title;
  final String? subtitle;
  final int subtitleMaxLines;
  final String category;
  final bool isPremium;
  final VoidCallback onTap;

  const ArticleCard({
    super.key,
    required this.title,
    this.subtitle,
    this.subtitleMaxLines = 1,
    required this.category,
    required this.isPremium,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final cleanSubtitle = subtitle?.trim() ?? '';

    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(20),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(20),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              // Left: 48x48 radius 14 soft-tinted icon box
              Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                  color: AppColors.catBlue.withValues(alpha: 0.16),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Icon(
                  getCategoryIcon(category),
                  color: AppColors.catBlue,
                  size: 24,
                ),
              ),
              const SizedBox(width: 14),
              // Middle: Title + optional VIP badge + optional subtitle
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Expanded(
                          child: Text(
                            title,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(
                              color: AppColors.text,
                              fontSize: 16,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                        if (isPremium) ...[
                          const SizedBox(width: 8),
                          const PremiumBadge(),
                        ],
                      ],
                    ),
                    if (cleanSubtitle.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        cleanSubtitle,
                        maxLines: subtitleMaxLines,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: AppColors.textSecondary,
                          fontSize: 13,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 12),
              // Right: circular 36x36 action button
              Container(
                width: 36,
                height: 36,
                decoration: const BoxDecoration(
                  shape: BoxShape.circle,
                  color: AppColors.primarySoft,
                ),
                child: const Icon(
                  Icons.arrow_forward_rounded,
                  color: AppColors.primaryOnDark,
                  size: 18,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
