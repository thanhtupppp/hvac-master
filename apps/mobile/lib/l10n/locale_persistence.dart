import 'package:flutter/widgets.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// User-facing unit system preference. Decoupled from locale — a VI user
/// may want Imperial, and an EN user may want Metric.
enum UnitSystem { metric, imperial }

extension UnitSystemX on UnitSystem {
  bool get isMetric => this == UnitSystem.metric;
  bool get isImperial => this == UnitSystem.imperial;

  /// Infer a reasonable default from a locale tag.
  static UnitSystem fromLocale(String? languageCode) {
    return languageCode == 'en' ? UnitSystem.imperial : UnitSystem.metric;
  }
}

/// Thin wrapper around `SharedPreferences` for unit-system persistence.
class LocalePreferences {
  LocalePreferences._();

  static const _kUnitSystem = 'app.unitSystem';
  static SharedPreferences? _prefs;

  static Future<SharedPreferences> get _preferences async {
    return _prefs ??= await SharedPreferences.getInstance();
  }

  static Future<UnitSystem> loadUnitSystem() async {
    final prefs = await _preferences;
    final raw = prefs.getString(_kUnitSystem);
    return UnitSystem.values.firstWhere(
      (u) => u.name == raw,
      orElse: () => UnitSystem.metric,
    );
  }

  static Future<void> saveUnitSystem(UnitSystem system) async {
    final prefs = await _preferences;
    await prefs.setString(_kUnitSystem, system.name);
  }

  /// Resolve the active unit system, falling back to the locale-derived
  /// default when no preference has been persisted yet.
  static Future<UnitSystem> resolveUnitSystem(Locale? locale) async {
    final prefs = await _preferences;
    final raw = prefs.getString(_kUnitSystem);
    if (raw == null) {
      return UnitSystemX.fromLocale(locale?.languageCode);
    }
    return UnitSystem.values.firstWhere(
      (u) => u.name == raw,
      orElse: () => UnitSystemX.fromLocale(locale?.languageCode),
    );
  }
}
