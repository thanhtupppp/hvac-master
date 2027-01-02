import 'dart:convert';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import '../models/article.dart';
import 'device_guard_service.dart';

const _adminApiBase = String.fromEnvironment(
  'ADMIN_API_BASE_URL',
  defaultValue: 'https://admin.1fix.io.vn',
);

enum ArticleDetailStatus { ok, vipRequired, rateLimited, accountLocked, error }

class ArticleDetailResult {
  final ArticleDetailStatus status;
  final Article? article;
  final String? message;

  const ArticleDetailResult({
    required this.status,
    this.article,
    this.message,
  });
}

/// Fetches full article body from the protected `/api/articles/[id]` endpoint
/// with in-memory session caching to avoid redundant calls.
class ArticleDetailService {
  ArticleDetailService._();

  static final Map<String, Article> _sessionCache = {};

  static void clearCache() => _sessionCache.clear();

  static Article? getCached(String articleId) => _sessionCache[articleId];

  static Future<ArticleDetailResult> fetchDetail(String articleId) async {
    final cached = _sessionCache[articleId];
    if (cached != null) {
      return ArticleDetailResult(
        status: ArticleDetailStatus.ok,
        article: cached,
      );
    }

    try {
      final user = FirebaseAuth.instance.currentUser;
      final idToken = await user?.getIdToken();
      if (idToken == null || idToken.isEmpty) {
        return const ArticleDetailResult(
          status: ArticleDetailStatus.error,
          message: 'Vui lòng đăng nhập để xem nội dung chi tiết.',
        );
      }

      final deviceId = await DeviceGuardService.getOrCreateDeviceId();
      final res = await http
          .get(
            Uri.parse('$_adminApiBase/api/articles/$articleId'),
            headers: {
              'Accept': 'application/json',
              'Authorization': 'Bearer $idToken',
              'X-Device-Id': deviceId,
            },
          )
          .timeout(const Duration(seconds: 12));

      final body = jsonDecode(res.body);
      final map = body is Map<String, dynamic> ? body : <String, dynamic>{};

      if (res.statusCode == 200 && map['article'] is Map<String, dynamic>) {
        final fullArticle = Article.fromJson(
          map['article'] as Map<String, dynamic>,
        );
        _sessionCache[articleId] = fullArticle;
        return ArticleDetailResult(
          status: ArticleDetailStatus.ok,
          article: fullArticle,
        );
      }

      if (res.statusCode == 402 || map['error'] == 'vip_required') {
        return ArticleDetailResult(
          status: ArticleDetailStatus.vipRequired,
          message: map['message'] as String?,
        );
      }

      if (res.statusCode == 429 || map['error'] == 'rate_limited') {
        return ArticleDetailResult(
          status: ArticleDetailStatus.rateLimited,
          message:
              map['message'] as String? ??
              'Bạn đang xem quá nhanh. Vui lòng chờ vài phút rồi thử lại.',
        );
      }

      if (res.statusCode == 403 && map['error'] == 'account_locked') {
        return ArticleDetailResult(
          status: ArticleDetailStatus.accountLocked,
          message: map['message'] as String?,
        );
      }

      return ArticleDetailResult(
        status: ArticleDetailStatus.error,
        message: map['message'] as String? ?? 'Không thể tải nội dung bài viết.',
      );
    } catch (e) {
      debugPrint('[ArticleDetailService] fetchDetail error: $e');
      return const ArticleDetailResult(
        status: ArticleDetailStatus.error,
        message: 'Lỗi kết nối mạng khi tải chi tiết bài viết.',
      );
    }
  }
}
