import 'atmospheric.dart';
import 'thermo_service.dart';

/// Pure-Dart Web implementation of [Thermodynamics] using [ThermoService]
/// (Antoine equations) without `dart:ffi` / `dart:io`.
class Thermodynamics {
  Thermodynamics({AtmosphericSettings? settings})
    : _settings = settings ?? AtmosphericSettings();

  final AtmosphericSettings _settings;

  AtmosphericSettings get settings => _settings;

  double getAtmosphericPressure() => _settings.pressureBar;

  double getTempFromPressure({
    required String refrigerant,
    required double pressure,
    required String pressureUnit,
    required bool isGauge,
    bool isDew = false,
  }) {
    final atm = getAtmosphericPressure();
    final double? antoineVal = ThermoService.getTempFromPressure(
      refrigerant: refrigerant,
      pressure: pressure,
      pressureUnit: pressureUnit,
      isGauge: isGauge,
      isDew: isDew,
      atmosphericPressure: atm,
    );
    return antoineVal ?? double.nan;
  }

  double getPressureFromTemp({
    required String refrigerant,
    required double tempCelsius,
    required String pressureUnit,
    required bool isGauge,
    bool isDew = false,
  }) {
    final atm = getAtmosphericPressure();
    final double? antoineVal = ThermoService.getPressureFromTemp(
      refrigerant: refrigerant,
      tempCelsius: tempCelsius,
      pressureUnit: pressureUnit,
      isGauge: isGauge,
      isDew: isDew,
      atmosphericPressure: atm,
    );
    return antoineVal ?? double.nan;
  }

  bool hasAntoine(String refrigerant) => ThermoService.hasAntoine(refrigerant);
}
