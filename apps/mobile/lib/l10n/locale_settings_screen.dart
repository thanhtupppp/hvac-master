import 'package:flutter/material.dart';
import 'package:easy_localization/easy_localization.dart';

import '../../core/theme/app_colors.dart';

/// Simple screen that lets the user pick between the supported locales
/// (`vi_VN` and `en_US`) and applies the change through
/// `EasyLocalization.setLocale`, which persists via `saveLocale: true`.
class LocaleSettingsScreen extends StatefulWidget {
  const LocaleSettingsScreen({super.key});

  @override
  State<LocaleSettingsScreen> createState() => _LocaleSettingsScreenState();
}

class _LocaleSettingsScreenState extends State<LocaleSettingsScreen> {
  late Locale _selected;

  @override
  void initState() {
    super.initState();
    final ez = EasyLocalization.of(context);
    _selected = ez?.locale ?? const Locale('vi', 'VN');
  }

  Future<void> _onSelect(Locale next) async {
    if (_selected == next) return;
    setState(() => _selected = next);
    try {
      final ez = EasyLocalization.of(context);
      if (ez == null) {
        debugPrint(
          '[LocaleSettings] EasyLocalization not found in widget tree',
        );
        return;
      }
      await ez.setLocale(next);
    } catch (e) {
      debugPrint('[LocaleSettings] Failed to set locale: $e');
      if (!mounted) return;
      setState(() => _selected = _selected);
      return;
    }
    if (!mounted) return;
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bgPrimary,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(
            Icons.arrow_back_ios_new,
            color: Colors.white,
            size: 20,
          ),
          onPressed: () => Navigator.of(context).pop(),
        ),
        title: Text(
          'settings.language'.tr(),
          style: const TextStyle(
            color: Colors.white,
            fontSize: 18,
            fontWeight: FontWeight.bold,
          ),
        ),
        centerTitle: true,
      ),
      body: RadioGroup<Locale>(
        groupValue: _selected,
        onChanged: (v) {
          if (v != null) _onSelect(v);
        },
        child: ListView(
          children: [
            const SizedBox(height: 8),
            RadioListTile<Locale>(
              value: const Locale('vi', 'VN'),
              activeColor: AppColors.accentPrimary,
              title: Text(
                'settings.languageVietnamese'.tr(),
                style: const TextStyle(color: Colors.white),
              ),
              subtitle: Text(
                'Tiếng Việt',
                style: TextStyle(color: AppColors.textSecondary),
              ),
            ),
            const Divider(color: AppColors.divider, height: 1),
            RadioListTile<Locale>(
              value: const Locale('en', 'US'),
              activeColor: AppColors.accentPrimary,
              title: Text(
                'settings.languageEnglish'.tr(),
                style: const TextStyle(color: Colors.white),
              ),
              subtitle: Text(
                'English',
                style: TextStyle(color: AppColors.textSecondary),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
