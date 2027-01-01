import 'package:flutter/material.dart';
import 'package:flutter/semantics.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:cloud_firestore/cloud_firestore.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/routes/app_routes.dart';
import '../../../models/article.dart';
import '../../../providers/history_provider.dart';
import '../../../providers/user_provider.dart';
import 'article_card.dart';

/// Reactive stream of the signed-in user's bookmarked articles (capped at 100).
/// Tied to [authUserProvider] so it automatically switches or clears on auth change.
final bookmarksProvider =
    StreamProvider<List<QueryDocumentSnapshot<Map<String, dynamic>>>>((ref) {
      final user = ref.watch(authUserProvider).asData?.value;
      if (user == null) {
        return const Stream.empty();
      }
      return FirebaseFirestore.instance
          .collection('users')
          .doc(user.uid)
          .collection('bookmarks')
          .orderBy('savedAt', descending: true)
          .limit(100)
          .snapshots()
          .map((snapshot) => snapshot.docs);
    });

class BookmarksTab extends ConsumerStatefulWidget {
  final VoidCallback onBack;

  const BookmarksTab({super.key, required this.onBack});

  @override
  ConsumerState<BookmarksTab> createState() => _BookmarksTabState();
}

class _BookmarksTabState extends ConsumerState<BookmarksTab> {
  bool _isOpeningArticle = false;
  final Set<String> _removedIds = <String>{};

  Future<void> _openBookmarkedArticle(String articleId) async {
    if (_isOpeningArticle) return;
    _isOpeningArticle = true;

    final rootNavigator = Navigator.of(context, rootNavigator: true);
    bool dialogOpen = true;
    showDialog<void>(
      context: context,
      barrierDismissible: false,
      useRootNavigator: true,
      builder: (_) => const PopScope(
        canPop: false,
        child: Center(
          child: CircularProgressIndicator(
            valueColor: AlwaysStoppedAnimation<Color>(AppColors.primaryOnDark),
          ),
        ),
      ),
    );

    void closeDialog() {
      if (!dialogOpen) return;
      dialogOpen = false;
      if (rootNavigator.mounted) {
        rootNavigator.pop();
      }
    }

    Article? article;
    try {
      final fullDoc = await FirebaseFirestore.instance
          .collection('articles')
          .doc(articleId)
          .get()
          .timeout(const Duration(seconds: 10));

      if (fullDoc.exists) {
        article = Article.fromFirestore(fullDoc);
      }
    } catch (e) {
      debugPrint('Bookmarks open article error: $e');
    } finally {
      closeDialog();
      _isOpeningArticle = false;
    }

    if (!mounted) return;
    if (article != null) {
      ref.read(historyProvider.notifier).addArticleToHistory(article.id);
      Navigator.pushNamed(context, AppRoutes.guideDetail, arguments: article);
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('guideDetail.loadArticleError'.tr())),
      );
    }
  }

  void _removeBookmark(
    String id,
    DocumentReference<Map<String, dynamic>> docRef,
    Map<String, dynamic> backupData,
  ) {
    setState(() => _removedIds.add(id));

    docRef.delete().catchError((e) {
      debugPrint('Delete bookmark error: $e');
      if (!mounted) return;
      setState(() => _removedIds.remove(id));
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Không thể bỏ lưu bài viết. Vui lòng thử lại.'),
        ),
      );
    });

    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(
        SnackBar(
          content: const Text('Đã bỏ lưu bài viết'),
          action: SnackBarAction(
            label: 'Hoàn tác',
            textColor: AppColors.primaryOnDark,
            onPressed: () {
              if (mounted) {
                setState(() => _removedIds.remove(id));
              }
              docRef
                  .set(backupData)
                  .catchError((e) => debugPrint('Undo bookmark error: $e'));
            },
          ),
        ),
      );
  }

  @override
  Widget build(BuildContext context) {
    final authAsync = ref.watch(authUserProvider);

    return authAsync.when(
      loading: () => const Center(
        child: CircularProgressIndicator(
          valueColor: AlwaysStoppedAnimation<Color>(AppColors.primaryOnDark),
        ),
      ),
      error: (_, _) => _buildUnauthenticatedState(context),
      data: (user) {
        if (user == null) {
          return _buildUnauthenticatedState(context);
        }
        return _buildBookmarksList(context);
      },
    );
  }

  Widget _buildUnauthenticatedState(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 24),
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Container(
              width: 84,
              height: 84,
              decoration: const BoxDecoration(
                shape: BoxShape.circle,
                color: AppColors.surface,
              ),
              child: const Icon(
                Icons.bookmark_outline_rounded,
                size: 40,
                color: AppColors.textSecondary,
              ),
            ),
            const SizedBox(height: 20),
            Text(
              'favorites.pleaseLogin'.tr(),
              textAlign: TextAlign.center,
              style: const TextStyle(
                color: AppColors.text,
                fontSize: 16,
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 24),
            SizedBox(
              width: double.infinity,
              height: 56,
              child: ElevatedButton.icon(
                icon: const Icon(Icons.login_rounded, size: 20),
                label: Text('nav.login'.tr()),
                onPressed: () => Navigator.pushNamed(context, AppRoutes.login),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildBookmarksList(BuildContext context) {
    final bookmarksAsync = ref.watch(bookmarksProvider);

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
                'favorites.title'.tr(),
                style: const TextStyle(
                  color: AppColors.text,
                  fontSize: 22,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ],
          ),
        ),
        Expanded(
          child: bookmarksAsync.when(
            loading: () => const Center(
              child: CircularProgressIndicator(
                valueColor: AlwaysStoppedAnimation<Color>(
                  AppColors.primaryOnDark,
                ),
              ),
            ),
            error: (err, _) {
              debugPrint('Bookmarks stream error: $err');
              return Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 24),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      const Icon(
                        Icons.error_outline_rounded,
                        size: 56,
                        color: AppColors.error,
                      ),
                      const SizedBox(height: 16),
                      const Text(
                        'Không thể tải danh sách đã lưu.',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          color: AppColors.text,
                          fontSize: 15,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                      const SizedBox(height: 16),
                      TextButton.icon(
                        icon: const Icon(Icons.refresh_rounded, size: 18),
                        label: const Text('Thử lại'),
                        onPressed: () => ref.invalidate(bookmarksProvider),
                      ),
                    ],
                  ),
                ),
              );
            },
            data: (docs) {
              final visible = docs
                  .where((d) => !_removedIds.contains(d.id))
                  .toList();

              if (visible.isEmpty) {
                return Center(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 24),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        Container(
                          width: 84,
                          height: 84,
                          decoration: const BoxDecoration(
                            shape: BoxShape.circle,
                            color: AppColors.surface,
                          ),
                          child: const Icon(
                            Icons.bookmark_border_rounded,
                            size: 40,
                            color: AppColors.textSecondary,
                          ),
                        ),
                        const SizedBox(height: 20),
                        Text(
                          'favorites.emptyTitle'.tr(),
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            color: AppColors.text,
                            fontSize: 16,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'favorites.emptyHint'.tr(),
                          style: const TextStyle(
                            color: AppColors.textSecondary,
                            fontSize: 13,
                            height: 1.4,
                          ),
                          textAlign: TextAlign.center,
                        ),
                      ],
                    ),
                  ),
                );
              }

              return ListView.separated(
                physics: const BouncingScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
                itemCount: visible.length,
                separatorBuilder: (_, _) => const SizedBox(height: 16),
                itemBuilder: (context, index) {
                  final doc = visible[index];
                  final docData = doc.data();
                  final articleId = doc.id;
                  final title = docData['title_vi'] as String? ?? '';
                  final brand = (docData['brand'] as String? ?? '')
                      .trim()
                      .toUpperCase();
                  final category = docData['category'] as String? ?? '';
                  final isPremium = docData['isPremium'] as bool? ?? false;

                  return Dismissible(
                    key: ValueKey('bookmark_$articleId'),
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
                    onDismissed: (_) => _removeBookmark(
                      articleId,
                      doc.reference,
                      Map.of(docData),
                    ),
                    child: Semantics(
                      customSemanticsActions: {
                        const CustomSemanticsAction(label: 'Bỏ lưu'): () =>
                            _removeBookmark(
                              articleId,
                              doc.reference,
                              Map.of(docData),
                            ),
                      },
                      child: ArticleCard(
                        title: title,
                        subtitle: brand.isNotEmpty
                            ? 'home.brandLabel'.tr(namedArgs: {'brand': brand})
                            : null,
                        category: category,
                        isPremium: isPremium,
                        onTap: () => _openBookmarkedArticle(articleId),
                      ),
                    ),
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
