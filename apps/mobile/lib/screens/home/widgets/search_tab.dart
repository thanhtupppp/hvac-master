import 'dart:async';
import 'dart:convert';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/routes/app_routes.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/utils/category_utils.dart';
import '../../../models/article.dart';
import '../../../providers/article_provider.dart';
import '../../../providers/history_provider.dart';
import '../../../core/widgets/state_views.dart';
import 'article_card.dart';

class SearchTab extends ConsumerStatefulWidget {
  final VoidCallback onBack;
  final FocusNode focusNode;

  const SearchTab({super.key, required this.onBack, required this.focusNode});

  @override
  ConsumerState<SearchTab> createState() => _SearchTabState();
}

class _SearchTabState extends ConsumerState<SearchTab> {
  final _searchController = TextEditingController();
  Timer? _searchDebounce;

  @override
  void initState() {
    super.initState();
    final initialQuery = ref.read(searchQueryProvider);
    if (initialQuery.isNotEmpty) {
      _searchController.text = initialQuery;
    }
    _searchController.addListener(_onSearchChanged);
  }

  @override
  void dispose() {
    _searchDebounce?.cancel();
    _searchController.removeListener(_onSearchChanged);
    _searchController.dispose();
    super.dispose();
  }

  void _onSearchChanged() {
    _searchDebounce?.cancel();
    _searchDebounce = Timer(const Duration(milliseconds: 250), () {
      if (!mounted) return;
      ref.read(searchQueryProvider.notifier).setQuery(_searchController.text);
    });
  }

  void _logSearchQuery(String text) {
    final q = text.trim().toLowerCase();
    if (q.length < 2 || q.length > 40) return;
    final id = base64Url.encode(utf8.encode(q));
    FirebaseFirestore.instance
        .collection('search_queries')
        .doc(id)
        .set({
          'query': q,
          'count': FieldValue.increment(1),
          'updatedAt': FieldValue.serverTimestamp(),
        }, SetOptions(merge: true))
        .catchError((e) => debugPrint('log search error: $e'));
  }

  @override
  Widget build(BuildContext context) {
    ref.listen<String>(searchQueryProvider, (_, next) {
      if (_searchController.text != next) {
        _searchController.text = next;
      }
    });

    final query = ref.watch(searchQueryProvider);
    final selectedCategory = ref.watch(searchCategoryProvider);
    final filteredArticles = ref.watch(filteredArticlesProvider);
    final allArticlesAsync = ref.watch(allArticlesProvider);
    final dynamicCategories = ref.watch(searchCategoriesProvider);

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
                onPressed: widget.onBack,
              ),
              Text(
                'home.searchTabTitle'.tr(),
                style: const TextStyle(
                  color: AppColors.text,
                  fontSize: 22,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 8),
          child: ListenableBuilder(
            listenable: widget.focusNode,
            builder: (context, _) {
              final focused = widget.focusNode.hasFocus;
              return TextField(
                controller: _searchController,
                focusNode: widget.focusNode,
                autocorrect: false,
                enableSuggestions: false,
                textInputAction: TextInputAction.search,
                onSubmitted: _logSearchQuery,
                style: const TextStyle(
                  color: AppColors.text,
                  fontSize: 15,
                  fontWeight: FontWeight.w500,
                ),
                decoration: InputDecoration(
                  hintText: 'home.searchHint'.tr(),
                  fillColor: focused
                      ? AppColors.primarySoft
                      : AppColors.surface,
                  prefixIcon: Icon(
                    Icons.search_rounded,
                    color: focused
                        ? AppColors.primaryOnDark
                        : AppColors.textSecondary,
                    size: 22,
                  ),
                  suffixIcon: ValueListenableBuilder<TextEditingValue>(
                    valueListenable: _searchController,
                    builder: (context, value, _) {
                      if (value.text.isEmpty) return const SizedBox.shrink();
                      return IconButton(
                        tooltip: 'common.clear'.tr(),
                        icon: const Icon(
                          Icons.close_rounded,
                          color: AppColors.textSecondary,
                          size: 20,
                        ),
                        onPressed: () {
                          _searchController.clear();
                          ref.read(searchQueryProvider.notifier).setQuery('');
                        },
                      );
                    },
                  ),
                ),
              );
            },
          ),
        ),

        if (dynamicCategories.length > 1)
          SizedBox(
            height: 48,
            child: ListView.builder(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 4),
              itemCount: dynamicCategories.length,
              itemBuilder: (context, index) {
                final catKey = dynamicCategories[index];
                final isSelected = selectedCategory == catKey;
                final displayTitle = getCategoryDisplayName(catKey);

                return Padding(
                  padding: const EdgeInsets.only(right: 10),
                  child: ChoiceChip(
                    label: Text(
                      displayTitle,
                      style: TextStyle(
                        color: isSelected
                            ? AppColors.onPrimary
                            : AppColors.textSecondary,
                        fontSize: 13,
                        fontWeight: isSelected
                            ? FontWeight.w600
                            : FontWeight.w500,
                      ),
                    ),
                    selected: isSelected,
                    onSelected: (selected) {
                      if (selected) {
                        ref
                            .read(searchCategoryProvider.notifier)
                            .setCategory(catKey);
                      }
                    },
                    selectedColor: AppColors.primary,
                    backgroundColor: AppColors.surface,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(14),
                      side: BorderSide(
                        color: isSelected
                            ? AppColors.primary
                            : AppColors.elevated,
                      ),
                    ),
                    showCheckmark: false,
                  ),
                );
              },
            ),
          ),

        const SizedBox(height: 8),

        Expanded(
          child: query.isEmpty
              ? _buildPopularSearches()
              : allArticlesAsync.when(
                  loading: () =>
                      const Center(child: CircularProgressIndicator()),
                  error: (_, _) => ErrorState(
                    message: 'history.loadError'.tr(),
                    onRetry: () => ref.invalidate(allArticlesProvider),
                  ),
                  data: (_) => _buildSearchResults(filteredArticles),
                ),
        ),
      ],
    );
  }

  Widget _buildPopularSearches() {
    final popularAsync = ref.watch(popularSearchQueriesProvider);
    final popularKeywords = popularAsync.asData?.value ?? const <String>[];
    if (popularKeywords.isEmpty) return const SizedBox.shrink();

    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'home.popularSearches'.tr(),
            style: const TextStyle(
              color: AppColors.text,
              fontSize: 16,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 16),
          Wrap(
            spacing: 12,
            runSpacing: 12,
            children: popularKeywords.map((kw) {
              return Material(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(14),
                child: InkWell(
                  borderRadius: BorderRadius.circular(14),
                  onTap: () {
                    _searchController.text = kw;
                    _searchController.selection = TextSelection.fromPosition(
                      TextPosition(offset: kw.length),
                    );
                    ref.read(searchQueryProvider.notifier).setQuery(kw);
                  },
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 12,
                    ),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: AppColors.elevated),
                    ),
                    child: Text(
                      kw,
                      style: const TextStyle(
                        color: AppColors.textSecondary,
                        fontSize: 13,
                        fontWeight: FontWeight.w500,
                      ),
                    ),
                  ),
                ),
              );
            }).toList(),
          ),
        ],
      ),
    );
  }

  Widget _buildSearchResults(List<Article> articles) {
    if (articles.isEmpty) {
      return EmptyState(
        icon: Icons.search_off_rounded,
        title: 'home.noResults'.tr(),
        subtitle: 'home.noResultsHint'.tr(),
      );
    }

    return ListView.separated(
      physics: const BouncingScrollPhysics(),
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
      itemCount: articles.length,
      separatorBuilder: (_, _) => const SizedBox(height: 16),
      itemBuilder: (context, index) {
        final article = articles[index];
        return ArticleCard(
          title: article.titleVi,
          subtitle: article.contentVi,
          subtitleMaxLines: 2,
          category: article.category,
          isPremium: article.isPremium,
          onTap: () {
            widget.focusNode.unfocus();
            ref.read(historyProvider.notifier).addArticleToHistory(article.id);
            Navigator.pushNamed(
              context,
              AppRoutes.guideDetail,
              arguments: article,
            );
          },
        );
      },
    );
  }
}
