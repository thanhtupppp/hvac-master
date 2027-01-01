import 'dart:async';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../models/user_model.dart';
import '../services/api_service.dart';
import '../services/zalo_notify_service.dart';

/// Reactive stream of the current FirebaseAuth user (including link/profile updates).
final authUserProvider = StreamProvider<User?>((ref) {
  return FirebaseAuth.instance.userChanges();
});

/// Exposes the real-time user profile state from Firestore.
final userProfileProvider = StreamProvider<UserModel?>((ref) {
  final authState = FirebaseAuth.instance.authStateChanges();

  // Transform auth state change stream into Firestore user document stream
  final controller = StreamController<UserModel?>();
  StreamSubscription? sub;

  final authSub = authState.listen((user) {
    sub?.cancel();
    if (user == null) {
      controller.add(null);
      return;
    }

    // Reference to user document
    final docRef = FirebaseFirestore.instance.collection('users').doc(user.uid);

    sub = docRef.snapshots().listen(
      (snapshot) async {
        if (!snapshot.exists) {
          // Automatically create user document if it doesn't exist yet
          final email = user.email ?? '';
          final defaultDisplayName = email.isNotEmpty
              ? email.split('@').first
              : 'Kỹ thuật viên';

          final initialData = {
            'email': email,
            'displayName': defaultDisplayName,
            'photoURL': 'purple',
            'isPremium': false,
            'status': 'active',
            'createdAt': FieldValue.serverTimestamp(),
            'updatedAt': FieldValue.serverTimestamp(),
          };

          try {
            await docRef.set(initialData);
            if (!user.isAnonymous) {
              unawaited(ZaloNotifyService.notifyNewUser());
            }
          } catch (e) {
            // If fail (e.g. offline), add a temporary model to stream
          }

          controller.add(
            UserModel(
              uid: user.uid,
              email: email,
              displayName: defaultDisplayName,
              photoURL: 'purple',
              isPremium: false,
              status: 'active',
            ),
          );
        } else {
          controller.add(UserModel.fromFirestore(snapshot));
        }
      },
      onError: (err) {
        controller.addError(err);
      },
    );
  });

  ref.onDispose(() {
    authSub.cancel();
    sub?.cancel();
    controller.close();
  });

  return controller.stream;
});

/// Convenience provider to check if current user is premium.
final isPremiumProvider = Provider<bool>((ref) {
  final userAsync = ref.watch(userProfileProvider);
  return userAsync.when(
    data: (user) => user?.isPremium ?? false,
    loading: () => false,
    error: (_, _) => false,
  );
});

/// Service class containing helper methods to update user profiles and delete accounts.
class UserProfileService {
  final FirebaseFirestore _db = FirebaseFirestore.instance;
  final FirebaseAuth _auth = FirebaseAuth.instance;

  /// Update the current user's display name.
  Future<void> updateDisplayName(String displayName) async {
    final user = _auth.currentUser;
    if (user == null) throw Exception('Chưa đăng nhập');

    await _db.collection('users').doc(user.uid).update({
      'displayName': displayName.trim(),
      'updatedAt': FieldValue.serverTimestamp(),
    });
  }

  /// Update the current user's preset avatar color.
  Future<void> updateAvatarColor(String colorName) async {
    final user = _auth.currentUser;
    if (user == null) throw Exception('Chưa đăng nhập');

    await _db.collection('users').doc(user.uid).update({
      'photoURL': colorName,
      'updatedAt': FieldValue.serverTimestamp(),
    });
  }

  /// Delete the user account via the trusted backend endpoint.
  ///
  /// The backend (Admin SDK) handles:
  ///  1. ID token verification (checkRevoked: true).
  ///  2. recent-login check via adminAuth.getUser().
  ///  3. Recursive deletion of all subcollections.
  ///  4. Deletion of the user Firestore document.
  ///  5. Deletion of the Firebase Auth account.
  ///
  /// Throws with a message containing 'đăng nhập lại' when the backend
  /// reports auth/requires-recent-login, so the UI can prompt re-auth.
  Future<void> deleteAccount() async {
    final user = _auth.currentUser;
    if (user == null) throw Exception('Chưa đăng nhập');

    // Force-refresh the ID token so the backend can verify it with
    // checkRevoked: true (checks token has not been invalidated since issue).
    final idToken = await user.getIdToken(true);
    if (idToken == null) {
      throw Exception('Không lấy được token xác thực. Vui lòng đăng nhập lại.');
    }

    final api = ApiService();
    try {
      final res = await api.post(
        '/api/profile/delete',
        body: {'uid': user.uid},
        idToken: idToken,
      );

      if (res.requiresRecentLogin) {
        throw Exception(
          'Hành động nhạy cảm - Vui lòng đăng nhập lại trước khi xóa tài khoản.',
        );
      }

      if (!res.ok) {
        throw Exception(
          res.errorMessage ?? 'Xóa tài khoản thất bại. Vui lòng thử lại.',
        );
      }
      // Backend succeeded — local sign-out is handled by the caller
      // (_executeDeleteAccount in profile_screen.dart).
    } finally {
      api.dispose();
    }
  }

  /// Force-refresh the current user's ID token so the next Firestore rule
  /// evaluation sees fresh custom claims (e.g. `isPremium` set by the
  /// webhook after a successful purchase).
  ///
  /// Background: Firebase ID tokens embed custom claims, but the SDK caches
  /// them until expiry (up to 1 hour). After the backend sets a new claim,
  /// the client must call `getIdToken(true)` to force a re-issue. Without
  /// this, the user keeps the stale "non-VIP" token for up to an hour and
  /// premium article reads are denied by the rule fast-path.
  ///
  /// The Firestore document write (users/{uid}.isPremium) happens
  /// immediately on the backend; the rule's fallback path also reads that
  /// document, so premium reads work even before the token refresh — but
  /// only at the cost of an extra user-doc read per evaluation. Calling
  /// this method after a successful purchase avoids that extra read.
  ///
  /// Safe to call when not signed in (no-op).
  Future<void> refreshIdToken() async {
    final user = _auth.currentUser;
    if (user == null) return;
    try {
      await user.getIdToken(true);
    } catch (e) {
      // Best-effort. The next auth state change or token expiry will
      // surface fresh claims; the user will see locked premium content
      // until then. Do not surface this as an error to the user — VIP
      // content is still server-rejected (correct behavior) for old tokens.
    }
  }
}

/// Provider exposing UserProfileService.
final userProfileServiceProvider = Provider((ref) => UserProfileService());
