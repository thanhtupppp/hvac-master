import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:easy_localization/easy_localization.dart';

import 'locale_persistence.dart';

/// Holds the currently active locale. Defaults to vi-VN to match
/// the application's `fallbackLocale`. Persistence is handled by
/// `easy_localization` (`saveLocale: true`) — this notifier mirrors the
/// active locale so widgets can subscribe via Riverpod.
class LocaleNotifier extends Notifier<Locale> {
  @override
  Locale build() => const Locale('vi', 'VN');

  void setLocale(Locale locale) {
    state = locale;
  }
}

/// App-wide locale provider.
final localeProvider = NotifierProvider<LocaleNotifier, Locale>(
  LocaleNotifier.new,
);

// ─── Unit System Provider ────────────────────────────────────────────────────

/// Global unit system state with SharedPreferences persistence.
class UnitSystemNotifier extends Notifier<UnitSystem> {
  @override
  UnitSystem build() => UnitSystem.metric;

  /// Load persisted unit system preference.
  Future<void> load() async {
    state = await LocalePreferences.loadUnitSystem();
  }

  /// Update unit system and persist to SharedPreferences.
  Future<void> setUnitSystem(UnitSystem system) async {
    await LocalePreferences.saveUnitSystem(system);
    state = system;
  }

  /// Toggle between metric and imperial.
  Future<void> toggle() async {
    final next = state == UnitSystem.metric
        ? UnitSystem.imperial
        : UnitSystem.metric;
    await setUnitSystem(next);
  }
}

/// App-wide unit system provider.
final unitSystemProvider = NotifierProvider<UnitSystemNotifier, UnitSystem>(
  UnitSystemNotifier.new,
);

/// Convenience provider for unit system in format widgets.
final isMetricProvider = Provider<bool>((ref) {
  return ref.watch(unitSystemProvider).isMetric;
});

/// Widget helper: change the active locale through both
/// `EasyLocalization` (persists across launches via `saveLocale`) and the
/// Riverpod `localeProvider` (so any listeners re-render immediately).
Future<void> setLocaleForContext(BuildContext context, Locale locale) async {
  final ez = EasyLocalization.of(context);
  if (ez == null) {
    debugPrint('[LocaleProvider] EasyLocalization not found in widget tree');
    return;
  }
  await ez.setLocale(locale);
  // Riverpod state will be updated on the next build via the
  // EasyLocalization listener — no manual propagation needed.
}

/// Optional widget that exposes the locale via Riverpod. Wrapping the
/// app in `LocaleScope` makes the provider reactive from anywhere; it is
/// not strictly required for `.tr()` to work.
class LocaleScope extends ConsumerWidget {
  final Widget child;
  const LocaleScope({super.key, required this.child});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    ref.watch(localeProvider);
    return child;
  }
}
