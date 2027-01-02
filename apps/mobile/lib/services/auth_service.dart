import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:google_sign_in/google_sign_in.dart';

import '../core/widgets/app_lock_gate.dart';
import '../providers/article_provider.dart';
import '../providers/history_provider.dart';
import '../providers/user_provider.dart';
import '../screens/home/widgets/bookmarks_tab.dart';
import 'article_detail_service.dart';
import 'revenuecat_service.dart';

class AuthService {
  AuthService._();

  static const _storage = FlutterSecureStorage();
  static const _legacyBiometricKey = 'biometric_enabled';

  /// Per-user biometric lock preference key so another account signing in on
  /// the same device (or after iOS reinstall) never inherits the previous
  /// user's lock state.
  static String biometricKey(String uid) => 'biometric_enabled_$uid';

  /// Signs out from Firebase, Google, RevenueCat, clears legacy unscoped
  /// biometric flag, and invalidates all user-scoped Riverpod providers using
  /// a [ProviderContainer] captured before async gaps.
  static Future<void> signOutAll(ProviderContainer container) async {
    container.read(appLockEnabledProvider.notifier).setEnabled(false);
    ArticleDetailService.clearCache();
    await _storage.delete(key: _legacyBiometricKey);

    try {
      await GoogleSignIn().signOut();
    } catch (e) {
      debugPrint('GoogleSignIn signOut error: $e');
    }

    await FirebaseAuth.instance.signOut();

    try {
      await RevenueCatService.instance.onAuthStateChanged(null);
    } catch (e) {
      debugPrint('RevenueCat logout sync error: $e');
    }

    container.invalidate(userProfileProvider);
    container.invalidate(authUserProvider);
    container.invalidate(bookmarksProvider);
    container.invalidate(historyProvider);
    container.invalidate(searchQueryProvider);
    container.invalidate(searchCategoryProvider);
  }
}
