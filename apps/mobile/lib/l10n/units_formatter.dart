import 'package:intl/intl.dart';

import '../core/hvac/units/power.dart';
import '../core/hvac/units/pressure.dart';
import '../core/hvac/units/temperature.dart';
import '../features/hydronic/constants/hydronic_constants.dart';
import 'locale_persistence.dart';

/// Pure-Dart helper that formats engineering values (temperature, flow,
/// pressure, power, head, numbers) using the provided UnitSystem.
class UnitsFormatter {
  UnitsFormatter._();

  /// Format a temperature given in Celsius. Returns e.g. `"0 °C"` or
  /// `"32 °F"`.
  static String formatTemperature(
    double celsius, {
    UnitSystem? override,
    String? langCode,
  }) {
    final system = override ?? UnitSystem.metric;
    if (system.isMetric) {
      return '${_formatNumber(celsius, fractionDigits: 0, langCode: langCode)} °C';
    }
    final f = TemperatureConverter.fromCelsius(
      celsius,
      TemperatureUnit.fahrenheit,
    );
    return '${_formatNumber(f, fractionDigits: 0, langCode: langCode)} °F';
  }

  /// Format a flow rate given in m³/h. Returns e.g. `"1.50 m³/h"` or
  /// `"8.81 GPM"`.
  static String formatFlow(
    double cubicMeterPerHour, {
    UnitSystem? override,
    String? langCode,
  }) {
    final system = override ?? UnitSystem.metric;
    if (system.isMetric) {
      return '${_formatNumber(cubicMeterPerHour, fractionDigits: 2, langCode: langCode)} m³/h';
    }
    final gpm = cubicMeterPerHour * HydronicConstants.m3hToGpm;
    return '${_formatNumber(gpm, fractionDigits: 2, langCode: langCode)} GPM';
  }

  /// Format a pressure given in Pascal. Returns e.g. `"100 kPa"` or
  /// `"14.5 psi"`.
  static String formatPressure(
    double pascal, {
    UnitSystem? override,
    String? langCode,
  }) {
    final system = override ?? UnitSystem.metric;
    if (system.isMetric) {
      final kpa = pascal / 1000.0;
      return '${_formatNumber(kpa, fractionDigits: 1, langCode: langCode)} kPa';
    }
    final psi = PressureConverter.fromPascal(pascal, PressureUnit.psi);
    return '${_formatNumber(psi, fractionDigits: 1, langCode: langCode)} psi';
  }

  /// Format a power given in Watts. Returns e.g. `"1.50 kW"` or
  /// `"5.12 BTU/h"` (Imperial uses BTU/h for HVAC power).
  static String formatPower(
    double watt, {
    UnitSystem? override,
    String? langCode,
  }) {
    final system = override ?? UnitSystem.metric;
    if (system.isMetric) {
      final kw = PowerConverter.fromWatts(watt, PowerUnit.kw);
      return '${_formatNumber(kw, fractionDigits: 2, langCode: langCode)} kW';
    }
    final btu = PowerConverter.fromWatts(watt, PowerUnit.btuHr);
    return '${_formatNumber(btu, fractionDigits: 2, langCode: langCode)} BTU/h';
  }

  /// Format a pump head given in metres. Returns e.g. `"10.0 m"` or
  /// `"32.8 ft"`.
  static String formatHead(
    double meter, {
    UnitSystem? override,
    String? langCode,
  }) {
    final system = override ?? UnitSystem.metric;
    if (system.isMetric) {
      return '${_formatNumber(meter, fractionDigits: 1, langCode: langCode)} m';
    }
    final ft = meter / HydronicConstants.ftToM;
    return '${_formatNumber(ft, fractionDigits: 1, langCode: langCode)} ft';
  }

  /// Locale-aware number formatting. Uses 'en' as the fallback locale.
  static String formatNumber(
    double value, {
    int? fractionDigits,
    String? langCode,
  }) {
    final lc = langCode ?? 'en';
    final fmt = NumberFormat.decimalPattern(lc);
    if (fractionDigits != null) {
      fmt.minimumFractionDigits = fractionDigits;
      fmt.maximumFractionDigits = fractionDigits;
    }
    return fmt.format(value);
  }

  // Internal helper so unit formatters reuse the same locale-aware
  // decimal formatting without duplicating the boilerplate.
  static String _formatNumber(
    double value, {
    required int fractionDigits,
    String? langCode,
  }) {
    return formatNumber(
      value,
      fractionDigits: fractionDigits,
      langCode: langCode,
    );
  }
}
