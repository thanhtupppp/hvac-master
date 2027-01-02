import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:easy_localization/easy_localization.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/routes/app_routes.dart';
import '../../../providers/article_provider.dart';
import '../../../models/article.dart';
import '../../../providers/history_provider.dart';

class PopularArticlesSection extends ConsumerWidget {
  const PopularArticlesSection({super.key});

  static const _badgeColors = [
    AppColors.catBlue,
    AppColors.catOrange,
    AppColors.catYellow,
  ];

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final popularAsync = ref.watch(popularArticlesProvider);
    final latestIds = ref
        .watch(latestArticlesProvider)
        .maybeWhen(
          data: (list) => list.map((a) => a.id).toSet(),
          orElse: () => const <String>{},
        );

    return popularAsync.when(
      loading: () => const SizedBox(
        height: 120,
        child: Center(
          child: CircularProgressIndicator(
            valueColor: AlwaysStoppedAnimation<Color>(AppColors.primary),
          ),
        ),
      ),
      error: (err, stack) => const SizedBox.shrink(),
      data: (rawArticles) {
        // Avoid duplicating items already shown in "Mã lỗi mới nhất" when data is small
        final articles = rawArticles
            .where((a) => !latestIds.contains(a.id))
            .toList();
        if (articles.isEmpty) return const SizedBox.shrink();

        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 24, 24, 14),
              child: Text(
                'home.popularArticles'.tr(),
                style: const TextStyle(
                  color: AppColors.text,
                  fontSize: 20,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            ListView.separated(
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              padding: const EdgeInsets.symmetric(horizontal: 24),
              itemCount: articles.length,
              separatorBuilder: (_, _) => const SizedBox(height: 16),
              itemBuilder: (context, index) {
                final article = articles[index];
                return _buildPopularCard(context, ref, article, index + 1);
              },
            ),
          ],
        );
      },
    );
  }

  Widget _buildPopularCard(
    BuildContext context,
    WidgetRef ref,
    Article article,
    int rank,
  ) {
    final badgeColor = _badgeColors[(rank - 1) % _badgeColors.length];
    final hasImage = article.imageUrl != null && article.imageUrl!.isNotEmpty;

    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(20),
      child: InkWell(
        onTap: () {
          ref.read(historyProvider.notifier).addArticleToHistory(article.id);
          Navigator.pushNamed(
            context,
            AppRoutes.guideDetail,
            arguments: article,
          );
        },
        borderRadius: BorderRadius.circular(20),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              // Left: 48x48 radius 14 thumbnail or category color icon box
              ClipRRect(
                borderRadius: BorderRadius.circular(14),
                child: hasImage
                    ? Image.network(
                        article.imageUrl!,
                        width: 48,
                        height: 48,
                        fit: BoxFit.cover,
                        errorBuilder: (_, _, _) =>
                            _buildIconBox(article, badgeColor),
                      )
                    : _buildIconBox(article, badgeColor),
              ),
              const SizedBox(width: 14),
              // Middle: Title (16/600 white) + Brand & views (13/400 textSecondary)
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      article.titleVi,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: AppColors.text,
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Row(
                      children: [
                        Text(
                          article.brand.toUpperCase(),
                          style: const TextStyle(
                            color: AppColors.textSecondary,
                            fontSize: 12,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                        const SizedBox(width: 8),
                        const Icon(
                          Icons.visibility_outlined,
                          color: AppColors.textSecondary,
                          size: 13,
                        ),
                        const SizedBox(width: 4),
                        Text(
                          _formatViewCount(article.viewCount),
                          style: const TextStyle(
                            color: AppColors.textSecondary,
                            fontSize: 12,
                          ),
                        ),
                        if (article.isPremium) ...[
                          const SizedBox(width: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(
                              horizontal: 6,
                              vertical: 2,
                            ),
                            decoration: BoxDecoration(
                              color: AppColors.warning,
                              borderRadius: BorderRadius.circular(999),
                            ),
                            child: Text(
                              'home.vipBadge'.tr(),
                              style: const TextStyle(
                                color: Colors.black,
                                fontSize: 9,
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                          ),
                        ],
                      ],
                    ),
                  ],
                ),
              ),
              const SizedBox(width: 12),
              // Right: circular 36x36 action button (spec: Play green or arrow)
              Container(
                width: 36,
                height: 36,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: rank <= 3
                      ? AppColors.success.withValues(alpha: 0.16)
                      : AppColors.primarySoft,
                ),
                child: Icon(
                  Icons.arrow_forward_rounded,
                  color: rank <= 3
                      ? AppColors.success
                      : AppColors.primaryOnDark,
                  size: 18,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _buildIconBox(Article article, Color color) {
    final initial = article.brand.isNotEmpty
        ? article.brand[0].toUpperCase()
        : '?';
    return Container(
      width: 48,
      height: 48,
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.16),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Center(
        child: Text(
          initial,
          style: TextStyle(
            color: color,
            fontSize: 20,
            fontWeight: FontWeight.w700,
          ),
        ),
      ),
    );
  }

  String _formatViewCount(int count) {
    if (count >= 1000) {
      return '${(count / 1000).toStringAsFixed(1)}k';
    }
    return '$count';
  }
}
