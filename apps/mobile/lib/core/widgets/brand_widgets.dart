import 'package:flutter/material.dart';

import '../theme/app_colors.dart';

/// Shared app logo + "HVAC Pro" wordmark using [Text.rich] so it respects
/// system text scaling and falls back gracefully if the asset fails to load.
class BrandMark extends StatelessWidget {
  final double logoSize;

  const BrandMark({super.key, this.logoSize = 48});

  @override
  Widget build(BuildContext context) {
    final radius = BorderRadius.circular(logoSize * 0.29);

    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        ClipRRect(
          borderRadius: radius,
          child: Image.asset(
            'assets/images/logo.png',
            width: logoSize,
            height: logoSize,
            fit: BoxFit.cover,
            excludeFromSemantics: true,
            errorBuilder: (_, _, _) => Container(
              width: logoSize,
              height: logoSize,
              decoration: BoxDecoration(
                color: AppColors.primarySoft,
                borderRadius: radius,
              ),
              child: Icon(
                Icons.ac_unit_rounded,
                color: AppColors.primaryOnDark,
                size: logoSize * 0.55,
              ),
            ),
          ),
        ),
        const SizedBox(width: 12),
        const Flexible(
          child: Text.rich(
            TextSpan(
              style: TextStyle(
                fontSize: 22,
                fontWeight: FontWeight.w800,
                letterSpacing: -0.4,
              ),
              children: [
                TextSpan(
                  text: '1',
                  style: TextStyle(color: AppColors.primaryOnDark),
                ),
                TextSpan(
                  text: 'Fix',
                  style: TextStyle(color: AppColors.text),
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}

/// Full-width pill CTA button (minHeight 56, radius 999, 25% primary glow)
/// matching the HVAC Pro UI Design System.
class PrimaryButton extends StatelessWidget {
  final String label;
  final VoidCallback? onPressed;
  final bool isLoading;
  final IconData? trailingIcon;

  const PrimaryButton({
    super.key,
    required this.label,
    required this.onPressed,
    this.isLoading = false,
    this.trailingIcon,
  });

  @override
  Widget build(BuildContext context) {
    final disabled = onPressed == null && !isLoading;

    return Container(
      width: double.infinity,
      constraints: const BoxConstraints(minHeight: 56),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(999),
        boxShadow: isLoading || disabled
            ? null
            : [
                BoxShadow(
                  color: AppColors.primary.withValues(alpha: 0.25),
                  blurRadius: 16,
                  offset: const Offset(0, 6),
                ),
              ],
      ),
      child: ElevatedButton(
        onPressed: isLoading ? null : onPressed,
        style: isLoading
            ? ElevatedButton.styleFrom(
                disabledBackgroundColor: AppColors.primary,
                disabledForegroundColor: AppColors.onPrimary,
              )
            : null,
        child: isLoading
            ? SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(
                  strokeWidth: 2.5,
                  semanticsLabel: label,
                  valueColor: const AlwaysStoppedAnimation<Color>(
                    AppColors.onPrimary,
                  ),
                ),
              )
            : trailingIcon == null
            ? Text(label, textAlign: TextAlign.center)
            : Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(child: Text(label, textAlign: TextAlign.center)),
                  const SizedBox(width: 8),
                  Icon(trailingIcon, size: 20),
                ],
              ),
      ),
    );
  }
}
