import 'dart:io' show Platform;

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

/// FCM token registration for the HVAC Master mobile client.
///
/// The admin VIP expiry cron (`apps/admin/functions/src/index.ts` →
/// `notifications.ts`) reads tokens from `users/{uid}/fcmTokens/{tokenId}`
/// where the **document id is the raw token string**. We mirror that shape
/// exactly so the cron's `sendEachForMulticast` has a target and the
/// per-token prune logic (`messaging/registration-token-not-registered`
/// → `pruneBatch.delete(ref)`) works without coordina­tion.
///
/// Scope:
///   - Registers the current device's FCM token on auth and on refresh.
///   - Removes the token on sign-out so a future user on the same device
///     does not receive the previous owner's VIP-expiry pushes.
///   - Listens for foreground messages and logs them — no local-notification
///     UI is rendered (deferred to a later sprint per task brief).
///
/// Out of scope:
///   - `flutter_local_notifications` integration (not required by the brief;
///     foreground messages are silent).
///   - Cleanup of stale tokens that FCM rejects with `NotFound`
///     (the cron prunes those on its own send).
///   - iOS APNs cert upload & Android `google-services.json` (deployment).
class FcmService {
  FcmService._();

  static final FcmService instance = FcmService._();

  /// Subcollection path used by the admin cron. Doc id == raw token.
  static const String _tokensSubcollection = 'fcmTokens';

  /// Android channel surfaced in the foreground when the cron sends a push.
  /// Must match the `<meta-data>` `default_notification_channel_id` declared
  /// in `AndroidManifest.xml`, and the `channelId` the cron sends via
  /// `android.notification.channelId` (default: `vip_default`).
  static const String androidChannelId = 'vip_default';
  static const String androidChannelName = 'VIP notifications';
  static const String androidChannelDescription =
      'Subscription status updates (e.g. VIP expiry).';

  /// Pairs APNs `category` sent by the cron (see notifications.ts).
  /// Useful for routing a future tap → paywall action.
  static const String iosVipExpiryCategory = 'VIP_EXPIRY';

  String? _token;
  bool _initialized = false;

  /// Current FCM token, or null if not yet initialized / permission denied.
  String? get token => _token;

  /// True once [init] has finished (or short-circuited on failure).
  bool get initialized => _initialized;

  /// Initialize FCM: request permission (iOS), fetch the device token,
  /// and subscribe to refresh events. Safe to call multiple times.
  Future<void> init() async {
    if (kIsWeb) {
      _initialized = true;
      return;
    }
    if (_initialized) return;

    final messaging = FirebaseMessaging.instance;

    NotificationSettings settings;
    try {
      settings = await messaging.getNotificationSettings();
    } catch (e) {
      debugPrint('[FCM] getNotificationSettings failed: $e');
      return;
    }

    // iOS (and macOS): permission must be requested explicitly. Android
    // 13+ also requires POST_NOTIFICATIONS, but firebase_messaging asks
    // for it on iOS only — Android permission is granted in AndroidManifest
    // when needed; we keep this guarded by Platform.isIOS to avoid the
    // runtime method channel complaint on Android devices.
    if (Platform.isIOS && settings.authorizationStatus == AuthorizationStatus.notDetermined) {
      try {
        settings = await messaging.requestPermission(
          alert: true,
          badge: true,
          sound: true,
        );
      } catch (e) {
        debugPrint('[FCM] requestPermission failed: $e');
      }
    }

    if (Platform.isIOS && settings.authorizationStatus == AuthorizationStatus.denied) {
      debugPrint('[FCM] iOS permission denied; token registration skipped.');
      // Still mark initialized so we don't loop on auth changes.
      _initialized = true;
      return;
    }

    try {
      _token = await messaging.getToken();
    } catch (e) {
      debugPrint('[FCM] getToken failed: $e');
      _initialized = true;
      return;
    }

    if (_token != null) {
      debugPrint('[FCM] device token acquired (last 6: ${_token!.substring(_token!.length - 6)})');
    } else {
      debugPrint('[FCM] no token returned (likely emulator without Google Play Services).');
      _initialized = true;
      return;
    }

    // Token refresh — FCM rotates the token periodically (e.g. when the app
    // is restored on a new device, or when the previous token is invalidated).
    // We push the new value to the currently signed-in user document.
    messaging.onTokenRefresh.listen((newToken) {
      debugPrint('[FCM] token refreshed (last 6: ${newToken.substring(newToken.length - 6)})');
      _token = newToken;
      _onTokenRefresh(newToken);
    });

    // Foreground messages: log only. The cron pushes VIP-expiry notifications
    // even when the app is in the foreground; without a UI plugin, the
    // system tray entry will not appear — that's a planned follow-up.
    FirebaseMessaging.onMessage.listen((RemoteMessage message) {
      debugPrint(
        '[FCM] foreground message id=${message.messageId} '
        'title=${message.notification?.title} '
        'type=${message.data['type']}',
      );
    });

    _initialized = true;
  }

  /// Push the refreshed token to the currently-signed-in user. No-op if
  /// the user is signed out (FCM tokens are anonymous w.r.t. Firebase Auth
  /// — there is no "current user" at the SDK level).
  Future<void> _onTokenRefresh(String newToken) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      debugPrint('[FCM] token refresh: no signed-in user; skipping upload.');
      return;
    }
    try {
      await _writeToken(uid, newToken);
    } catch (e) {
      debugPrint('[FCM] token refresh upload failed for uid=$uid: $e');
    }
  }

  /// Register the current device's token against a Firebase user.
  /// Called from the auth listener after `RevenueCatService.onAuthStateChanged`.
  /// Idempotent: re-registering the same device on the same user overwrites
  /// the doc in-place. Multiple devices on the same user get distinct
  /// document ids (because the token string differs per device).
  Future<void> addTokenToUser(String uid) async {
    final current = _token;
    if (current == null) {
      debugPrint('[FCM] addTokenToUser: no token; skipping uid=$uid.');
      return;
    }
    try {
      await _writeToken(uid, current);
      debugPrint('[FCM] token registered for uid=$uid.');
    } catch (e) {
      debugPrint('[FCM] addTokenToUser failed for uid=$uid: $e');
    }
  }

  /// Remove the current device's token from a user — called on sign-out.
  /// The cron prunes `NotFound` responses on its own; this is the local
  /// cleanup path so the same device on a different account doesn't
  /// receive the previous account's pushes.
  Future<void> removeTokenFromUser(String uid) async {
    final current = _token;
    if (current == null) {
      debugPrint('[FCM] removeTokenFromUser: no token; skipping uid=$uid.');
      return;
    }
    try {
      await FirebaseFirestore.instance
          .collection('users')
          .doc(uid)
          .collection(_tokensSubcollection)
          .doc(current)
          .delete();
      debugPrint('[FCM] token removed for uid=$uid.');
    } catch (e) {
      debugPrint('[FCM] removeTokenFromUser failed for uid=$uid: $e');
    }
  }

  /// Common writer: tokens are stored with id == raw token, so the cron's
  /// `sendEachForMulticast` and its batch-delete of stale tokens work
  /// without any cross-side index. The cron only reads `doc.id`, so the
  /// metadata fields here are observational (debug + multi-device support
  /// queries) — a plain `set` overwrites on every re-registration.
  Future<void> _writeToken(String uid, String token) async {
    final docRef = FirebaseFirestore.instance
        .collection('users')
        .doc(uid)
        .collection(_tokensSubcollection)
        .doc(token);

    await docRef.set(<String, dynamic>{
      'platform': Platform.isIOS ? 'ios' : (Platform.isAndroid ? 'android' : 'other'),
      'lastSeenAt': FieldValue.serverTimestamp(),
      'updatedAt': FieldValue.serverTimestamp(),
    });
  }
}
