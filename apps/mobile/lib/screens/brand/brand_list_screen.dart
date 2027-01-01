import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/routes/app_routes.dart';
import '../../core/theme/app_colors.dart';
import '../../core/widgets/state_views.dart';
import '../../providers/article_provider.dart';

class BrandListScreen extends ConsumerWidget {
  final String category;
  final String categoryName;

  const BrandListScreen({
    super.key,
    required this.category,
    required this.categoryName,
  });

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final brandsAsync = ref.watch(brandsByCategoryProvider(category));

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(title: Text('brandList.title'.tr())),
      body: brandsAsync.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (err, _) {
          debugPrint('BrandList error: $err');
          return ErrorState(
            message: 'brandList.errorLoadBrands'.tr(),
            onRetry: () {
              ref.invalidate(articlesByCategoryProvider(category));
              ref.invalidate(brandsProvider);
              ref.invalidate(brandsByCategoryProvider(category));
            },
          );
        },
        data: (items) {
          if (items.isEmpty) {
            return EmptyState(
              icon: Icons.category_outlined,
              title: 'brandList.empty'.tr(),
            );
          }

          final bottomPad = MediaQuery.paddingOf(context).bottom + 24;

          return Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(24, 12, 24, 16),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      categoryName.toUpperCase(),
                      style: const TextStyle(
                        color: AppColors.primaryOnDark,
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 1.2,
                      ),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'brandList.subtitle'.tr(),
                      style: const TextStyle(
                        color: AppColors.textSecondary,
                        fontSize: 14,
                      ),
                    ),
                  ],
                ),
              ),
              Expanded(
                child: GridView.builder(
                  physics: const BouncingScrollPhysics(),
                  padding: EdgeInsets.fromLTRB(24, 0, 24, bottomPad),
                  gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                    maxCrossAxisExtent: 200,
                    crossAxisSpacing: 16,
                    mainAxisSpacing: 16,
                    childAspectRatio: 1.05,
                  ),
                  itemCount: items.length,
                  itemBuilder: (context, index) {
                    return _BrandGridItem(
                      item: items[index],
                      category: category,
                      categoryName: categoryName,
                    );
                  },
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _BrandGridItem extends StatelessWidget {
  final BrandWithCount item;
  final String category;
  final String categoryName;

  const _BrandGridItem({
    required this.item,
    required this.category,
    required this.categoryName,
  });

  @override
  Widget build(BuildContext context) {
    final brand = item.brand;
    final brandColor = AppColors.brandColor(brand.id);
    final initial =
        brand.name.trim().characters.firstOrNull?.toUpperCase() ?? '?';

    return Material(
      color: AppColors.surface,
      borderRadius: BorderRadius.circular(20),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: () {
          Navigator.of(context).pushNamed(
            AppRoutes.guideList,
            arguments: {
              'category': category,
              'categoryName': categoryName,
              'brand': brand.id,
              'brandName': brand.name,
            },
          );
        },
        child: Stack(
          children: [
            Positioned(
              right: -20,
              bottom: -20,
              child: ExcludeSemantics(
                child: Container(
                  width: 84,
                  height: 84,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    gradient: RadialGradient(
                      colors: [
                        brandColor.withValues(alpha: 0.14),
                        Colors.transparent,
                      ],
                    ),
                  ),
                ),
              ),
            ),
            Center(
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    ExcludeSemantics(
                      child: Container(
                        width: 52,
                        height: 52,
                        decoration: BoxDecoration(
                          color: brandColor.withValues(alpha: 0.18),
                          borderRadius: BorderRadius.circular(14),
                        ),
                        child: Center(
                          child: Text(
                            initial,
                            style: TextStyle(
                              color: brandColor,
                              fontSize: 22,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                      ),
                    ),
                    const SizedBox(height: 12),
                    Text(
                      brand.name,
                      style: const TextStyle(
                        color: AppColors.text,
                        fontSize: 16,
                        fontWeight: FontWeight.w600,
                      ),
                      textAlign: TextAlign.center,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${item.articleCount}',
                      style: const TextStyle(
                        color: AppColors.textSecondary,
                        fontSize: 12,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
