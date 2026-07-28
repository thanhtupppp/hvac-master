import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:google_mobile_ads/google_mobile_ads.dart';

/// Ad service configuration constants.
class AdConfig {
  AdConfig._();

  /// Minimum interval between interstitial ads (in seconds).
  static const int interstitialCooldownSeconds = 180; // 3 minutes

  /// Admob app ID (configure via Google AdMob console).
  static const String appId = 'ca-app-pub-xxxxxxxx~xxxxxxxx';

  /// Interstitial ad unit ID.
  static const String interstitialAdUnitId = 'ca-app-pub-xxxxxxxx/xxxxxxxx';

  /// Whether ads are enabled (can disable for testing/premium).
  static bool adsEnabled = true;
}

/// Ad loading state.
enum AdState { notLoaded, loading, loaded, failed }

/// Singleton ad service with frequency capping and premium suppression.
class AdService {
  AdService._();

  static final AdService instance = AdService._();

  InterstitialAd? _interstitialAd;
  AdState _state = AdState.notLoaded;
  DateTime? _lastShownAt;

  /// Initialize the ad service. Call once at app startup.
  Future<void> initialize() async {
    if (kIsWeb) return;

    await MobileAds.instance.initialize();
  }

  /// Check if user is premium (should not see ads).
  /// Import revenuecat_service and check kUseRevenueCat.
  bool _shouldShowAds(bool isPremium) {
    if (!AdConfig.adsEnabled) return false;
    if (isPremium) return false;
    return true;
  }

  /// Check if cooldown has passed since last ad was shown.
  bool get _isCooldownPassed {
    if (_lastShownAt == null) return true;
    final elapsed = DateTime.now().difference(_lastShownAt!).inSeconds;
    return elapsed >= AdConfig.interstitialCooldownSeconds;
  }

  /// Pre-load the interstitial ad.
  void preload({required bool isPremium}) {
    if (!_shouldShowAds(isPremium)) return;
    if (_state == AdState.loading || _state == AdState.loaded) return;

    _state = AdState.loading;
    InterstitialAd.load(
      adUnitId: AdConfig.interstitialAdUnitId,
      request: const AdRequest(),
      adLoadCallback: InterstitialAdLoadCallback(
        onAdLoaded: (ad) {
          _interstitialAd = ad;
          _state = AdState.loaded;
          debugPrint('[AdService] Interstitial ad loaded.');
        },
        onAdFailedToLoad: (error) {
          _state = AdState.failed;
          debugPrint('[AdService] Ad load failed: $error');
          // Auto-retry after cooldown
          Future.delayed(
            Duration(seconds: AdConfig.interstitialCooldownSeconds),
            () {
              if (_state != AdState.loaded) {
                _state = AdState.notLoaded;
              }
            },
          );
        },
      ),
    );
  }

  /// Show interstitial ad if ready and cooldown passed.
  /// Returns true if ad was shown, false otherwise.
  Future<bool> showInterstitial({
    required bool isPremium,
    required VoidCallback? onDismissed,
  }) async {
    if (!_shouldShowAds(isPremium)) return false;
    if (!_isCooldownPassed) {
      debugPrint('[AdService] Ad cooldown not passed yet.');
      return false;
    }
    if (_state != AdState.loaded || _interstitialAd == null) {
      debugPrint('[AdService] No ad ready to show.');
      // Trigger preload for next time
      preload(isPremium: isPremium);
      return false;
    }

    final ad = _interstitialAd!;
    _interstitialAd = null;
    _state = AdState.notLoaded;
    _lastShownAt = DateTime.now();

    final completer = Completer<bool>();

    ad.fullScreenContentCallback = FullScreenContentCallback(
      onAdDismissedFullScreenContent: (_) {
        onDismissed?.call();
        completer.complete(true);
      },
      onAdFailedToShowFullScreenContent: (_, error) {
        debugPrint('[AdService] Failed to show ad: $error');
        completer.complete(false);
      },
    );

    ad.show();
    return completer.future;
  }

  /// Dispose resources.
  void dispose() {
    _interstitialAd?.dispose();
    _interstitialAd = null;
    _state = AdState.notLoaded;
  }
}
