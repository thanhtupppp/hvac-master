import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../models/article.dart';
import '../services/catalog_service.dart';

final firestoreProvider = Provider<FirebaseFirestore>((ref) {
  return FirebaseFirestore.instance;
});

/// Single CDN-backed catalog snapshot (Cloudflare R2 + offline cache).
/// When non-null, all article & brand providers derive from this in memory
/// with ZERO Firestore reads. Falls back to Firestore when `null`.
final catalogProvider = FutureProvider<CatalogSnapshot?>((ref) async {
  ref.keepAlive();
  return CatalogService.fetchCatalog();
});

class Brand {
  final String id;
  final String name;

  Brand({required this.id, required this.name});

  factory Brand.fromFirestore(DocumentSnapshot doc) {
    final data = doc.data() as Map<String, dynamic>? ?? {};
    return Brand(id: doc.id, name: data['name'] as String? ?? doc.id);
  }
}

final allArticlesProvider = FutureProvider<List<Article>>((ref) async {
  ref.keepAlive();
  final catalog = await ref.watch(catalogProvider.future);
  if (catalog != null) return catalog.articles;

  final firestore = ref.watch(firestoreProvider);
  final snapshot = await firestore.collection('articles').get();
  return snapshot.docs.map((doc) => Article.fromFirestore(doc)).toList();
});

final brandsProvider = FutureProvider<List<Brand>>((ref) async {
  ref.keepAlive();
  final catalog = await ref.watch(catalogProvider.future);
  if (catalog != null && catalog.brands.isNotEmpty) {
    return catalog.brands.map((b) => Brand(id: b.id, name: b.name)).toList();
  }

  final firestore = ref.watch(firestoreProvider);
  final snapshot = await firestore.collection('brands').get();
  return snapshot.docs.map((doc) => Brand.fromFirestore(doc)).toList();
});

final articlesByCategoryProvider = FutureProvider.family<List<Article>, String>(
  (ref, category) async {
    ref.keepAlive();
    final catalog = await ref.watch(catalogProvider.future);
    if (catalog != null) {
      return catalog.articles.where((a) => a.category == category).toList();
    }

    final firestore = ref.watch(firestoreProvider);
    final snapshot = await firestore
        .collection('articles')
        .where('category', isEqualTo: category)
        .get();
    return snapshot.docs.map((doc) => Article.fromFirestore(doc)).toList();
  },
);

class BrandWithCount {
  final Brand brand;
  final int articleCount;

  const BrandWithCount({required this.brand, required this.articleCount});
}

/// Filters [brandsProvider] to brands that have at least one article in
/// [category], along with the exact article count per brand.
final brandsByCategoryProvider = FutureProvider.autoDispose
    .family<List<BrandWithCount>, String>((ref, category) async {
      final articlesF = ref.watch(articlesByCategoryProvider(category).future);
      final brandsF = ref.watch(brandsProvider.future);
      final articles = await articlesF;
      final brands = await brandsF;

      final counts = <String, int>{};
      for (final article in articles) {
        counts[article.brand] = (counts[article.brand] ?? 0) + 1;
      }

      return brands
          .where((b) => (counts[b.id] ?? 0) > 0)
          .map((b) => BrandWithCount(brand: b, articleCount: counts[b.id]!))
          .toList();
    });

final articlesByCategoryAndBrandProvider =
    FutureProvider.family<List<Article>, Map<String, String>>((
      ref,
      params,
    ) async {
      ref.keepAlive();
      final category = params['category'] ?? '';
      final brand = params['brand'] ?? '';
      final catalog = await ref.watch(catalogProvider.future);
      if (catalog != null) {
        return catalog.articles
            .where((a) => a.category == category && a.brand == brand)
            .toList();
      }

      final firestore = ref.watch(firestoreProvider);
      final snapshot = await firestore
          .collection('articles')
          .where('category', isEqualTo: category)
          .where('brand', isEqualTo: brand)
          .get();
      return snapshot.docs.map((doc) => Article.fromFirestore(doc)).toList();
    });

class SearchQueryNotifier extends Notifier<String> {
  @override
  String build() => '';

  void setQuery(String query) {
    state = query;
  }
}

final searchQueryProvider = NotifierProvider<SearchQueryNotifier, String>(
  SearchQueryNotifier.new,
);

class SearchCategoryNotifier extends Notifier<String> {
  @override
  String build() => 'all';

  void setCategory(String category) {
    state = category;
  }
}

final searchCategoryProvider = NotifierProvider<SearchCategoryNotifier, String>(
  SearchCategoryNotifier.new,
);

/// Distinct category list derived from [allArticlesProvider], recomputed only
/// when the article list changes.
final searchCategoriesProvider = Provider<List<String>>((ref) {
  final articlesAsync = ref.watch(allArticlesProvider);
  return articlesAsync.when(
    data: (articles) => ['all', ...articles.map((a) => a.category).toSet()],
    loading: () => const ['all'],
    error: (_, _) => const ['all'],
  );
});

final filteredArticlesProvider = Provider<List<Article>>((ref) {
  final articlesAsync = ref.watch(allArticlesProvider);
  final query = ref.watch(searchQueryProvider).trim().toLowerCase();
  final category = ref.watch(searchCategoryProvider);

  return articlesAsync.when(
    data: (articles) {
      return articles.where((article) {
        final matchesCategory =
            category == 'all' || article.category == category;
        final matchesQuery =
            query.isEmpty ||
            article.titleVi.toLowerCase().contains(query) ||
            article.causesVi.toLowerCase().contains(query) ||
            article.stepsVi.toLowerCase().contains(query) ||
            article.notesVi.toLowerCase().contains(query);
        return matchesCategory && matchesQuery;
      }).toList();
    },
    loading: () => [],
    error: (_, _) => [],
  );
});

final latestArticlesProvider = FutureProvider<List<Article>>((ref) async {
  ref.keepAlive();
  final catalog = await ref.watch(catalogProvider.future);
  if (catalog != null) {
    final sorted = List<Article>.from(catalog.articles)
      ..sort((a, b) {
        final aDate = a.createdAt ?? DateTime.fromMillisecondsSinceEpoch(0);
        final bDate = b.createdAt ?? DateTime.fromMillisecondsSinceEpoch(0);
        return bDate.compareTo(aDate);
      });
    return sorted.take(10).toList();
  }

  final firestore = ref.watch(firestoreProvider);
  final snapshot = await firestore
      .collection('articles')
      .orderBy('createdAt', descending: true)
      .limit(10)
      .get();
  return snapshot.docs.map((doc) => Article.fromFirestore(doc)).toList();
});

final popularArticlesProvider = FutureProvider<List<Article>>((ref) async {
  ref.keepAlive();
  final catalog = await ref.watch(catalogProvider.future);
  if (catalog != null) {
    final sorted = List<Article>.from(catalog.articles)
      ..sort((a, b) => b.viewCount.compareTo(a.viewCount));
    return sorted.take(10).toList();
  }

  final firestore = ref.watch(firestoreProvider);
  final snapshot = await firestore
      .collection('articles')
      .orderBy('viewCount', descending: true)
      .limit(10)
      .get();
  return snapshot.docs.map((doc) => Article.fromFirestore(doc)).toList();
});

final popularSearchQueriesProvider = FutureProvider<List<String>>((ref) async {
  ref.keepAlive();
  const fallback = [
    'EB1 Electrolux',
    'OE Daikin',
    'H11 Panasonic',
    'Mất nguồn',
    'Nháy đèn',
  ];
  try {
    final firestore = ref.watch(firestoreProvider);
    final snapshot = await firestore
        .collection('search_queries')
        .orderBy('count', descending: true)
        .limit(8)
        .get();
    final queries = snapshot.docs
        .map((doc) => (doc.data()['query'] as String?)?.trim() ?? '')
        .where((q) => q.isNotEmpty)
        .toList();
    return queries.isNotEmpty ? queries : fallback;
  } catch (_) {
    return fallback;
  }
});
