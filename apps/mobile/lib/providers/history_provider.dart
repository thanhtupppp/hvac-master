import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'user_provider.dart';

class HistoryNotifier extends AsyncNotifier<List<String>> {
  static const _maxItems = 20;

  String get _historyKey {
    final uid = ref.read(authUserProvider).asData?.value?.uid;
    return 'recent_articles_history_${uid ?? 'guest'}';
  }

  @override
  Future<List<String>> build() async {
    final uid = ref.watch(authUserProvider).asData?.value?.uid;
    final key = 'recent_articles_history_${uid ?? 'guest'}';
    final prefs = await SharedPreferences.getInstance();
    return prefs.getStringList(key) ?? [];
  }

  Future<void> addArticleToHistory(String articleId) async {
    final key = _historyKey;
    final prefs = await SharedPreferences.getInstance();
    final currentHistory = List<String>.from(prefs.getStringList(key) ?? []);

    // Only increment viewCount if this is a new view (not already at top)
    final isNewView =
        currentHistory.isEmpty || currentHistory.first != articleId;

    currentHistory.remove(articleId);
    currentHistory.insert(0, articleId);

    if (currentHistory.length > _maxItems) {
      currentHistory.removeRange(_maxItems, currentHistory.length);
    }

    await prefs.setStringList(key, currentHistory);
    state = AsyncData(currentHistory);

    // Increment viewCount in Firestore (fire-and-forget)
    if (isNewView) {
      FirebaseFirestore.instance
          .collection('articles')
          .doc(articleId)
          .update({'viewCount': FieldValue.increment(1)})
          .catchError((_) {});
    }
  }

  Future<void> removeArticle(String articleId) async {
    final key = _historyKey;
    final current = List<String>.from(state.asData?.value ?? const <String>[]);
    current.remove(articleId);
    // Update state synchronously so Dismissible removes the item on the next frame.
    state = AsyncData(current);

    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setStringList(key, current);
    } catch (_) {}
  }

  Future<void> restoreArticle(String articleId, int index) async {
    final key = _historyKey;
    final current = List<String>.from(state.asData?.value ?? const <String>[]);
    current.remove(articleId);
    final safeIndex = index.clamp(0, current.length);
    current.insert(safeIndex, articleId);
    if (current.length > _maxItems) {
      current.removeRange(_maxItems, current.length);
    }
    state = AsyncData(current);

    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setStringList(key, current);
    } catch (_) {}
  }

  Future<void> clearHistory() async {
    final key = _historyKey;
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(key);
    state = const AsyncData([]);
  }
}

final historyProvider = AsyncNotifierProvider<HistoryNotifier, List<String>>(
  HistoryNotifier.new,
);
