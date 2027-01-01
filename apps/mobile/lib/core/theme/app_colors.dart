import 'package:flutter/material.dart';

class AppColors {
  AppColors._();

  // --- HVAC Pro UI Design System Tokens ---
  static const Color bg = Color(0xFF181A20);
  static const Color surface = Color(0xFF1F222A);
  static const Color elevated = Color(0xFF35383F);

  /// Solid CTA / chip / FAB background (5.93:1 with white text).
  static const Color primary = Color(0xFF0369A1); // Sky 700
  static const Color onPrimary = Color(0xFFFFFFFF);

  /// Links, focused icons, and active tab labels on dark bg/surface (7.4–8.1:1).
  static const Color primaryOnDark = Color(0xFF38BDF8); // Sky 400

  /// 8% opacity of [primary] — update alongside [primary] if changed.
  static const Color primarySoft = Color(0x140369A1);

  static const Color text = Color(0xFFFFFFFF);
  static const Color textSecondary = Color(0xFF9E9E9E);
  static const Color hint = Color(0xFF8A8A8A); // ~4.6:1 on surface

  static const Color success = Color(0xFF22C55E);
  static const Color warning = Color(0xFFF59E0B);
  static const Color error = Color(0xFFEF4444); // Borders & icons
  static const Color errorText = Color(0xFFF87171); // ~5.7:1 small error text
  static const Color info = Color(0xFF3B82F6);

  static const Color catBlue = Color(0xFF3B82F6);
  static const Color catOrange = Color(0xFFF97316);
  static const Color catYellow = Color(0xFFFACC15);

  /// Brand accent colors keyed by lowercase brand ID.
  static const Map<String, Color> brandColors = {
    'daikin': Color(0xFF0284C7),
    'panasonic': Color(0xFF2563EB),
    'toshiba': Color(0xFFDC2626),
    'lg': Color(0xFFDB2777),
    'electrolux': Color(0xFF0D9488),
    'samsung': Color(0xFF3B82F6),
  };

  static Color brandColor(String id) =>
      brandColors[id.toLowerCase()] ?? primary;

  // --- Legacy Aliases (mapped to the new design system) ---
  static const Color bgPrimary = bg;
  static const Color bgSecondary = surface;
  static const Color bgCard = surface;

  static const Color accentPrimary = primary;
  static const Color accentBright = primaryOnDark;
  static const Color accentVivid = primary;

  static const Color textPrimary = text;
  static const Color textMuted = hint;

  static const Color eventBlock = primary;
  static const Color dotInactive = elevated;
  static const Color divider = elevated;

  static const Map<int, Color> slate = {
    50: Color(0xFFF8FAFC),
    100: Color(0xFFF1F5F9),
    200: Color(0xFFE2E8F0),
    300: Color(0xFFCBD5E1),
    400: Color(0xFF94A3B8),
    500: Color(0xFF64748B),
    600: Color(0xFF475569),
    700: Color(0xFF334155),
    800: Color(0xFF1E293B),
    900: Color(0xFF0F172A),
    950: Color(0xFF020617),
  };
}
