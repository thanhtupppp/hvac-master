import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart' show PlatformException;
import 'package:purchases_flutter/purchases_flutter.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// RevenueCat integration is opt-in so local/dev builds do not call the SDK.
const bool kUseRevenueCat = bool.fromEnvironment(
  'USE_REVENUECAT',
  defaultValue: false,
);

/// RevenueCat service — singleton wrapper around purchases_flutter v10.
/// Call RevenueCatService.initialize() once in main() after Firebase init.
class RevenueCatService {
  RevenueCatService._();

  static final RevenueCatService instance = RevenueCatService._();

  /// RevenueCat API key passed via --dart-define=REVENUECAT_API_KEY=...
  /// Prefix with "goog_" for Google Play, "appl_" for App Store.
  String get _apiKey {
    // ignore: avoid_dynamic_calls
    const apiKey = String.fromEnvironment(
      'REVENUECAT_API_KEY',
      defaultValue: '',
    );
    if (apiKey.isNotEmpty) return apiKey;

    // Development fallback — never ship with a real entitlement.
    assert(() {
      // ignore: avoid_print
      print(
        '[RevenueCat] WARNING: Using placeholder API key in debug mode. '
        'Set --dart-define=REVENUECAT_API_KEY=goog_... for real purchases.',
      );
      return true;
    }());

    // In release builds, a missing key is a configuration error.
    // Fail fast rather than silently doing nothing on purchase attempts.
    assert(() {
      // debugPrint in release is a no-op, but the key check below throws.
      return true;
    }());
    if (!kDebugMode && apiKey.isEmpty) {
      throw StateError(
        '[RevenueCat] REVENUECAT_API_KEY is not set. '
        'Pass --dart-define=REVENUECAT_API_KEY=goog_... when building.',
      );
    }
    return 'YOUR_REVENUECAT_API_KEY';
  }

  /// Entitlement identifier as configured in the RevenueCat dashboard.
  /// This must match exactly (e.g., "vip", "premium", "pro").
  static const String entitlementId = 'vip';

  bool _initialized = false;

  /// Initialize the RevenueCat SDK. Call once at app startup, after Firebase.
  Future<void> initialize() async {
    if (kIsWeb || !kUseRevenueCat || _initialized) return;

    final apiKey = _apiKey;

    // Skip configuration entirely when running without a real key —
    // otherwise the SDK crashes on every Purchases.* call.
    if (apiKey == 'YOUR_REVENUECAT_API_KEY') {
      debugPrint(
        '[RevenueCat] Skipping initialization: '
        'REVENUECAT_API_KEY not provided. Purchases are disabled.',
      );
      return;
    }

    await Purchases.setLogLevel(kDebugMode ? LogLevel.debug : LogLevel.error);

    // purchases_flutter v10+ uses PurchasesConfiguration
    await Purchases.configure(PurchasesConfiguration(apiKey));

    _initialized = true;

    // Sync Firebase user with RevenueCat so backend receives correct UID
    await _syncUser();
  }

  /// Sync the current Firebase user to RevenueCat.
  ///
  /// RevenueCat uses the Firebase UID as its appUserID. The Play purchase
  /// created for that session therefore carries the UID as
  /// obfuscatedExternalAccountId, allowing RTDN processing to update the
  /// matching Firestore user document. Logging in a real UID after an
  /// anonymous session also lets RevenueCat merge purchases from both IDs.
  Future<void> _syncUser() async {
    if (!kUseRevenueCat || !_initialized) return;

    final user = FirebaseAuth.instance.currentUser;
    try {
      if (user != null) {
        await Purchases.logIn(user.uid);
      } else {
        await Purchases.logOut();
      }
    } on PlatformException catch (e) {
      debugPrint(
        '[RevenueCat] user identity sync PlatformException: '
        'code=${e.code} message=${e.message}',
      );
    } catch (e) {
      debugPrint('[RevenueCat] user identity sync failed: $e');
    }
  }

  /// Call this on Firebase Auth state changes (login/logout).
  Future<void> onAuthStateChanged(User? user) async {
    if (!kUseRevenueCat || !_initialized) return;
    try {
      if (user != null) {
        await Purchases.logIn(user.uid);
      } else {
        await Purchases.logOut();
      }
    } on PlatformException catch (e) {
      debugPrint(
        '[RevenueCat] onAuthStateChanged PlatformException: '
        'code=${e.code} message=${e.message}',
      );
    } catch (e) {
      debugPrint('[RevenueCat] onAuthStateChanged failed: $e');
    }
  }

  // ─── Offerings ───────────────────────────────────────────────────────────

  /// Fetch packages configured in the RevenueCat dashboard.
  Future<Offerings?> getOfferings() async {
    if (!kUseRevenueCat || !_initialized) {
      debugPrint('[RevenueCat] getOfferings skipped: SDK not initialized.');
      return null;
    }
    try {
      return await Purchases.getOfferings();
    } catch (e) {
      debugPrint('[RevenueCat] getOfferings failed: $e');
      return null;
    }
  }

  /// Get the default (annual) package from the current offering.
  /// Falls back to the first available package if no annual found.
  Package? getDefaultPackage(Offerings? offerings) {
    if (offerings == null) return null;
    final current = offerings.current;
    if (current == null) return null;

    return _bestPackage(current.availablePackages);
  }

  Package? _bestPackage(List<Package> packages) {
    if (packages.isEmpty) return null;

    // Prefer annual, then monthly, then any other
    return packages.firstWhere(
      (p) => p.packageType == PackageType.annual,
      orElse: () => packages.firstWhere(
        (p) => p.packageType == PackageType.monthly,
        orElse: () => packages.first,
      ),
    );
  }

  // ─── Purchase ────────────────────────────────────────────────────────────

  /// Purchase a package. Returns true if VIP entitlement is now active.
  /// Throws [UserCancelledException] if user dismisses the paywall.
  /// Throws other exceptions on purchase failure.
  Future<bool> purchase(Package package) async {
    if (!kUseRevenueCat || !_initialized) {
      debugPrint('[RevenueCat] purchase skipped: SDK not initialized.');
      return false;
    }

    // Auth can change while the paywall is open; sync immediately before
    // purchase so the Play transaction is tagged with the latest Firebase UID.
    await _syncUser();
    final result = await Purchases.purchase(PurchaseParams.package(package));
    final customerInfo = result.customerInfo;
    return customerInfo.entitlements.all[entitlementId]?.isActive == true;
  }

  /// Restore purchases. Returns true if any active entitlement was restored.
  Future<bool> restore() async {
    if (!kUseRevenueCat || !_initialized) {
      debugPrint('[RevenueCat] restore skipped: SDK not initialized.');
      return false;
    }
    await _syncUser();
    final customerInfo = await Purchases.restorePurchases();
    return customerInfo.entitlements.all[entitlementId]?.isActive == true;
  }

  // ─── Entitlement status ──────────────────────────────────────────────────

  /// True if the VIP entitlement is currently active.
  Future<bool> isVipActive() async {
    if (!kUseRevenueCat || !_initialized) return false;
    try {
      final info = await Purchases.getCustomerInfo();
      return info.entitlements.all[entitlementId]?.isActive == true;
    } catch (e) {
      debugPrint('[RevenueCat] isVipActive failed: $e');
      return false;
    }
  }

  /// True if the user is currently in a free trial period.
  Future<bool> isInTrial() async {
    if (!kUseRevenueCat || !_initialized) return false;
    try {
      final info = await Purchases.getCustomerInfo();
      return info.entitlements.all[entitlementId]?.isActive == true &&
          info.entitlements.all[entitlementId]?.willRenew == false;
    } catch (e) {
      return false;
    }
  }

  /// Expiry date of the current entitlement, or null.
  Future<DateTime?> getExpiryDate() async {
    if (!kUseRevenueCat || !_initialized) return null;
    try {
      final info = await Purchases.getCustomerInfo();
      final dateStr = info.entitlements.all[entitlementId]?.expirationDate;
      return dateStr != null ? DateTime.tryParse(dateStr) : null;
    } catch (e) {
      return null;
    }
  }

  /// The product ID (SKU) of the active entitlement, or null.
  Future<String?> getActiveProductId() async {
    if (!kUseRevenueCat || !_initialized) return null;
    try {
      final info = await Purchases.getCustomerInfo();
      return info.entitlements.all[entitlementId]?.productIdentifier;
    } catch (e) {
      return null;
    }
  }
}
