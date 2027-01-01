import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import '../models/article.dart';

class CatalogBrand {
  final String id;
  final String name;

  const CatalogBrand({required this.id, required this.name});

  factory CatalogBrand.fromJson(Map<String, dynamic> json) {
    final id = json['id'] as String? ?? '';
    final name = json['name'] as String?;
    return CatalogBrand(
      id: id,
      name: (name != null && name.trim().isNotEmpty) ? name : id,
    );
  }
}

class CatalogSnapshot {
  final int version;
  final List<CatalogBrand> brands;
  final List<Article> articles;

  const CatalogSnapshot({
    required this.version,
    required this.brands,
    required this.articles,
  });

  static CatalogSnapshot? tryParse(String rawJson) {
    try {
      final decoded = jsonDecode(rawJson);
      if (decoded is! Map<String, dynamic>) return null;

      final rawBrands = decoded['brands'];
      final rawArticles = decoded['articles'];
      if (rawArticles is! List) return null;

      final brands = rawBrands is List
          ? rawBrands
                .whereType<Map>()
                .map((b) => CatalogBrand.fromJson(Map<String, dynamic>.from(b)))
                .toList()
          : const <CatalogBrand>[];

      final articles = rawArticles
          .whereType<Map>()
          .map((a) => Article.fromJson(Map<String, dynamic>.from(a)))
          .where((a) => a.id.isNotEmpty)
          .toList();

      return CatalogSnapshot(
        version: (decoded['version'] as num?)?.toInt() ?? 0,
        brands: brands,
        articles: articles,
      );
    } catch (e) {
      debugPrint('CatalogSnapshot parse error: $e');
      return null;
    }
  }
}

/// Fetches the static article/brand catalog from Cloudflare R2 CDN with local
/// SharedPreferences caching for offline use. Returns `null` when neither CDN
/// nor local cache is available so callers can fall back to Firestore.
class CatalogService {
  CatalogService._();

  static const catalogUrl = 'https://cdn.1fix.io.vn/data/catalog.json';
  static const _cacheKey = 'cdn_catalog_json_v1';

  static Future<CatalogSnapshot?> fetchCatalog() async {
    // 1. Try fetching fresh catalog from Cloudflare R2 CDN
    try {
      final res = await http
          .get(Uri.parse(catalogUrl))
          .timeout(const Duration(seconds: 6));

      if (res.statusCode == 200 && res.body.isNotEmpty) {
        final body = utf8.decode(res.bodyBytes);
        final parsed = CatalogSnapshot.tryParse(body);
        if (parsed != null && parsed.articles.isNotEmpty) {
          try {
            final prefs = await SharedPreferences.getInstance();
            await prefs.setString(_cacheKey, body);
          } catch (e) {
            debugPrint('Catalog cache write error: $e');
          }
          return parsed;
        }
      }
    } catch (e) {
      debugPrint('Catalog CDN fetch failed (trying local cache): $e');
    }

    // 2. Fall back to local offline cache
    try {
      final prefs = await SharedPreferences.getInstance();
      final cached = prefs.getString(_cacheKey);
      if (cached != null && cached.isNotEmpty) {
        final parsed = CatalogSnapshot.tryParse(cached);
        if (parsed != null && parsed.articles.isNotEmpty) {
          return parsed;
        }
      }
    } catch (e) {
      debugPrint('Catalog cache read error: $e');
    }

    return null;
  }
}
