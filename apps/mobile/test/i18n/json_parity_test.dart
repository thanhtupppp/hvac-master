import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

/// Ensures the keys defined in the Vietnamese translation file are an
/// exact superset of those in the English file. The inverse direction
/// (`en` contains keys not in `vi`) is also enforced — both files must
/// stay in lockstep.
void main() {
  test('vi-VN.json and en-US.json have identical key sets', () {
    final viPath = 'assets/translations/vi-VN.json';
    final enPath = 'assets/translations/en-US.json';

    final viRaw = File(viPath).readAsStringSync();
    final enRaw = File(enPath).readAsStringSync();

    final vi = json.decode(viRaw) as Map<String, dynamic>;
    final en = json.decode(enRaw) as Map<String, dynamic>;

    final viKeys = _flatten(vi).toSet();
    final enKeys = _flatten(en).toSet();

    final missingInEn = viKeys.difference(enKeys);
    final missingInVi = enKeys.difference(viKeys);

    expect(
      missingInEn,
      isEmpty,
      reason: 'Keys present in vi-VN.json but missing in en-US.json: '
          '${missingInEn.join(", ")}',
    );
    expect(
      missingInVi,
      isEmpty,
      reason: 'Keys present in en-US.json but missing in vi-VN.json: '
          '${missingInVi.join(", ")}',
    );
  });
}

/// Recursively collects dotted key paths from a nested map.
Set<String> _flatten(
  Map<String, dynamic> map, [
  String prefix = '',
]) {
  final result = <String>{};
  map.forEach((key, value) {
    final path = prefix.isEmpty ? key : '$prefix.$key';
    if (value is Map<String, dynamic>) {
      result.addAll(_flatten(value, path));
    } else {
      result.add(path);
    }
  });
  return result;
}