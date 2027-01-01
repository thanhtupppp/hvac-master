import 'dart:async';
import 'dart:ui' as ui;
import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:firebase_core/firebase_core.dart';
import 'firebase_options.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'services/revenuecat_service.dart';
import 'services/fcm_service.dart';
import 'services/ad_service.dart';
import 'screens/onboarding/onboarding_screen.dart';
import 'screens/home/home_screen.dart';
import 'core/theme/app_theme.dart';
import 'core/routes/app_routes.dart';
import 'core/widgets/app_lock_gate.dart';
import 'l10n/locale_persistence.dart';

final GlobalKey<NavigatorState> appNavigatorKey = GlobalKey<NavigatorState>();

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  SystemChrome.setSystemUIOverlayStyle(
    const SystemUiOverlayStyle(
      statusBarColor: Colors.transparent,
      statusBarIconBrightness: Brightness.light,
      statusBarBrightness: Brightness.dark,
    ),
  );

  await EasyLocalization.ensureInitialized();

  await Firebase.initializeApp(options: DefaultFirebaseOptions.currentPlatform);

  // Pre-load persisted unit system into SharedPreferences cache.
  await LocalePreferences.loadUnitSystem();

  if (!kIsWeb) {
    unawaited(AdService.instance.initialize());
  }

  // RevenueCat must know the Firebase identity before any purchase starts.
  await _initRevenueCat();

  runApp(
    ProviderScope(
      child: EasyLocalization(
        supportedLocales: const [Locale('vi', 'VN'), Locale('en', 'US')],
        path: 'assets/translations',
        fallbackLocale: const Locale('vi', 'VN'),
        saveLocale: true,
        child: const HvacApp(),
      ),
    ),
  );
}

Future<void> _initRevenueCat() async {
  // Wait for Firebase to restore the persisted anonymous or signed-in user
  // before assigning RevenueCat's appUserID.
  await FirebaseAuth.instance.authStateChanges().first;
  await RevenueCatService.instance.initialize();

  // FCM init is independent of the IAP flag: it is free and idempotent.
  // The token survives logout/login because FCM is tied to the device, not
  // the Firebase user. We initialize once and reuse the token across auth
  // changes via add/remove hooks.
  await FcmService.instance.init();

  // A later sign-in aliases the anonymous RevenueCat customer to the Firebase
  // UID, preserving purchases made before authentication. FCM token
  // registration runs AFTER the RevenueCat hook so the user is properly
  // identified before we write to users/{uid}/fcmTokens/{token}.
  //
  // We also need the *previous* uid at sign-out so we can prune the token
  // from that user's subcollection. `authStateChanges` does not surface the
  // previous value, so we maintain it in a local variable below.
  String? previousUid;

  // Use a Completer to ensure we don't miss the first auth state after init.
  // This prevents race condition where the listener might trigger before
  // we finish setting up the previousUid variable.
  final completer = Completer<void>();

  FirebaseAuth.instance.authStateChanges().listen((user) async {
    // If this is the first emission (during init), wait until setup is complete
    if (!completer.isCompleted) {
      final currentUid = user?.uid;
      final previous = previousUid;
      previousUid = currentUid;

      RevenueCatService.instance.onAuthStateChanged(user);

      if (user != null) {
        FcmService.instance.addTokenToUser(user.uid);
      } else if (previous != null) {
        // Sign-out path: the current user is null but the prior user is
        // known. Remove this device's token from their subcollection so the
        // next account signed in on the same device doesn't receive the
        // previous owner's VIP-expiry pushes.
        FcmService.instance.removeTokenFromUser(previous);
      }

      completer.complete();
    } else {
      // Subsequent auth state changes
      final currentUid = user?.uid;
      final previous = previousUid;
      previousUid = currentUid;

      RevenueCatService.instance.onAuthStateChanged(user);

      if (user != null) {
        FcmService.instance.addTokenToUser(user.uid);
      } else if (previous != null) {
        FcmService.instance.removeTokenFromUser(previous);
      }
    }
  });

  // Wait for the first emission to complete setup
  await completer.future;
}

class HvacApp extends ConsumerWidget {
  const HvacApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final locale = context.locale;
    final isRtl = _isRtlLocale(locale);

    return Directionality(
      textDirection: isRtl ? ui.TextDirection.rtl : ui.TextDirection.ltr,
      child: MaterialApp(
        navigatorKey: appNavigatorKey,
        title: 'app.title'.tr(),
        localizationsDelegates: [
          ...context.localizationDelegates,
          GlobalMaterialLocalizations.delegate,
          GlobalWidgetsLocalizations.delegate,
          GlobalCupertinoLocalizations.delegate,
        ],
        supportedLocales: context.supportedLocales,
        locale: locale,
        theme: AppTheme.dark,
        darkTheme: AppTheme.dark,
        themeMode: ThemeMode.dark,
        onGenerateRoute: AppRoutes.onGenerateRoute,
        builder: (context, child) => AppLockGate(
          navigatorKey: appNavigatorKey,
          child: child ?? const SizedBox.shrink(),
        ),
        home: StreamBuilder<User?>(
          stream: FirebaseAuth.instance.authStateChanges(),
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting) {
              return const Scaffold(
                body: Center(child: CircularProgressIndicator()),
              );
            }
            if (snapshot.hasData) {
              return const HomeScreen();
            }
            return const OnboardingScreen();
          },
        ),
      ),
    );
  }

  /// Returns true for RTL locales (Arabic, Hebrew, Persian, Urdu).
  static bool _isRtlLocale(Locale locale) {
    final code = locale.languageCode.toLowerCase();
    return ['ar', 'he', 'fa', 'ur', 'ps', 'sd'].contains(code);
  }
}
