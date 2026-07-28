import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/legacy.dart';
import 'package:easy_localization/easy_localization.dart';

/// Holds the currently active locale. Defaults to vi-VN to match
/// the application's `fallbackLocale`. Persistence is handled by
/// `easy_localization` (`saveLocale: true`) — this notifier mirrors the
/// active locale so widgets can subscribe via Riverpod.
class LocaleNotifier extends StateNotifier<Locale> {
  LocaleNotifier() : super(const Locale('vi', 'VN'));

  /// Updates the in-memory locale state. Persistence is handled by
  /// callers that invoke `EasyLocalization.of(context).setLocale`.
  void setLocale(Locale locale) {
    state = locale;
  }
}

/// App-wide locale provider.
final localeProvider = StateNotifierProvider<LocaleNotifier, Locale>(
  (ref) => LocaleNotifier(),
);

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
