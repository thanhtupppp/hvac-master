import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:easy_localization/easy_localization.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/routes/app_routes.dart';
import '../../../providers/article_provider.dart';
import '../../../models/article.dart';
import '../../../providers/history_provider.dart';
import '../../../providers/user_provider.dart';
import 'article_card.dart';

class HistoryTab extends ConsumerWidget {
  final VoidCallback onBack;
  const HistoryTab({super.key, required this.onBack});

  Future<void> _confirmClear(BuildContext context, WidgetRef ref) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('history.clearConfirmTitle'.tr()),
        content: Text('history.clearConfirmBody'.tr()),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: Text('common.cancel'.tr()),
          ),
          TextButton(
            onPressed: () => Navigator.pop(ctx, true),
            style: TextButton.styleFrom(foregroundColor: AppColors.errorText),
            child: Text('history.clearAll'.tr()),
          ),
        ],
      ),
    );
    if (ok == true) {
      await ref.read(historyProvider.notifier).clearHistory();
    }
  }

  void _removeItem(
    BuildContext context,
    WidgetRef ref,
    String articleId,
    int originalIndex,
  ) {
    final container = ProviderScope.containerOf(context);
    final ownerUid = ref.read(authUserProvider).asData?.value?.uid;

    ref.read(historyProvider.notifier).removeArticle(articleId);
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: Text('history.removed'.tr()),
          action: SnackBarAction(
            label: 'common.undo'.tr(),
            textColor: AppColors.primaryOnDark,
            onPressed: () {
              final currentUid = container
                  .read(authUserProvider)
                  .asData
                  ?.value
                  ?.uid;
              if (currentUid != ownerUid) return;
              container
                  .read(historyProvider.notifier)
                  .restoreArticle(articleId, originalIndex);
            },
          ),
        ),
      );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final historyAsync = ref.watch(historyProvider);
    final allAsync = ref.watch(allArticlesProvider);
    final hasHistory = historyAsync.asData?.value.isNotEmpty ?? false;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(12, 16, 24, 8),
          child: Row(
            children: [
              IconButton(
                icon: const Icon(
                  Icons.arrow_back_rounded,
                  color: AppColors.text,
                  size: 22,
                ),
                onPressed: onBack,
              ),
              Expanded(
                child: Text(
                  'history.title'.tr(),
                  style: const TextStyle(
                    color: AppColors.text,
                    fontSize: 22,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ),
              if (hasHistory)
                TextButton(
                  onPressed: () => _confirmClear(context, ref),
                  child: Text('history.clearAll'.tr()),
                ),
            ],
          ),
        ),
        Expanded(
          child: historyAsync.when(
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (e, _) {
              debugPrint('History error: $e');
              return _ErrorState(
                onRetry: () => ref.invalidate(historyProvider),
              );
            },
            data: (ids) {
              if (ids.isEmpty) return const _EmptyState();
              return allAsync.when(
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (e, _) {
                  debugPrint('Articles error: $e');
                  return _ErrorState(
                    onRetry: () => ref.invalidate(allArticlesProvider),
                  );
                },
                data: (all) {
                  final byId = {for (final a in all) a.id: a};
                  final items = ids
                      .map((id) => byId[id])
                      .whereType<Article>()
                      .toList();
                  if (items.isEmpty) return const _EmptyState();

                  return ListView.separated(
                    physics: const BouncingScrollPhysics(),
                    padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
                    itemCount: items.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 16),
                    itemBuilder: (context, i) {
                      final article = items[i];
                      final originalIndex = ids.indexOf(article.id);
                      return Dismissible(
                        key: ValueKey('history_${article.id}'),
                        direction: DismissDirection.endToStart,
                        background: Container(
                          alignment: Alignment.centerRight,
                          padding: const EdgeInsets.only(right: 24),
                          decoration: BoxDecoration(
                            color: AppColors.error.withValues(alpha: 0.2),
                            borderRadius: BorderRadius.circular(20),
                          ),
                          child: const Icon(
                            Icons.delete_outline_rounded,
                            color: AppColors.errorText,
                            size: 26,
                          ),
                        ),
                        onDismissed: (_) => _removeItem(
                          context,
                          ref,
                          article.id,
                          originalIndex,
                        ),
                        child: Semantics(
                          customSemanticsActions: {
                            CustomSemanticsAction(
                              label: 'history.removeAction'.tr(),
                            ): () => _removeItem(
                              context,
                              ref,
                              article.id,
                              originalIndex,
                            ),
                          },
                          child: ArticleCard(
                            title: article.titleVi,
                            subtitle: article.brand.trim().isNotEmpty
                                ? 'home.brandLabel'.tr(
                                    namedArgs: {
                                      'brand': article.brand
                                          .trim()
                                          .toUpperCase(),
                                    },
                                  )
                                : null,
                            category: article.category,
                            isPremium: article.isPremium,
                            onTap: () {
                              ref
                                  .read(historyProvider.notifier)
                                  .addArticleToHistory(article.id);
                              Navigator.pushNamed(
                                context,
                                AppRoutes.guideDetail,
                                arguments: article,
                              );
                            },
                          ),
                        ),
                      );
                    },
                  );
                },
              );
            },
          ),
        ),
      ],
    );
  }
}

class _EmptyState extends StatelessWidget {
  const _EmptyState();

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Container(
            width: 84,
            height: 84,
            decoration: const BoxDecoration(
              shape: BoxShape.circle,
              color: AppColors.surface,
            ),
            child: const Icon(
              Icons.history_rounded,
              size: 40,
              color: AppColors.textSecondary,
            ),
          ),
          const SizedBox(height: 20),
          Text(
            'history.emptyTitle'.tr(),
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: AppColors.text,
              fontSize: 16,
              fontWeight: FontWeight.w600,
            ),
          ),
        ],
      ),
    ),
  );
}

class _ErrorState extends StatelessWidget {
  final VoidCallback onRetry;
  const _ErrorState({required this.onRetry});

  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 24),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Icon(
            Icons.error_outline_rounded,
            size: 56,
            color: AppColors.error,
          ),
          const SizedBox(height: 16),
          Text(
            'history.loadError'.tr(),
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: AppColors.text,
              fontSize: 15,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 16),
          TextButton.icon(
            icon: const Icon(Icons.refresh_rounded, size: 18),
            label: Text('common.retry'.tr()),
            onPressed: onRetry,
          ),
        ],
      ),
    ),
  );
}
