import 'package:flutter/material.dart';
import 'package:easy_localization/easy_localization.dart';
import '../../../core/theme/app_colors.dart';

enum HomeTab { home, search, bookmarks, history, settings }

/// Bottom navigation bar matching the HVAC Pro UI Design System:
/// 4 destinations + a floating 56x56 circular center action button.
class HvacBottomNav extends StatelessWidget {
  final HomeTab selectedTab;
  final ValueChanged<HomeTab> onSelectTab;
  final VoidCallback onCenterTap;

  const HvacBottomNav({
    super.key,
    required this.selectedTab,
    required this.onSelectTab,
    required this.onCenterTap,
  });

  @override
  Widget build(BuildContext context) {
    return MediaQuery.withClampedTextScaling(
      maxScaleFactor: 1.3,
      child: Container(
        decoration: const BoxDecoration(
          color: AppColors.bg,
          border: Border(top: BorderSide(color: AppColors.elevated, width: 1)),
        ),
        child: SafeArea(
          top: false,
          child: SizedBox(
            height: 76,
            child: Row(
              children: [
                _NavItem(
                  icon: Icons.home_outlined,
                  activeIcon: Icons.home_rounded,
                  label: 'nav.home'.tr(),
                  isSelected: selectedTab == HomeTab.home,
                  onTap: () => onSelectTab(HomeTab.home),
                ),
                _NavItem(
                  icon: Icons.search_rounded,
                  activeIcon: Icons.manage_search_rounded,
                  label: 'nav.lookup'.tr(),
                  isSelected: selectedTab == HomeTab.search,
                  onTap: () => onSelectTab(HomeTab.search),
                ),
                // Center circular action button (56x56, primary, glow 25%)
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 6),
                  child: Transform.translate(
                    offset: const Offset(0, -6),
                    child: Semantics(
                      button: true,
                      label: 'nav.tools'.tr(),
                      child: Material(
                        color: Colors.transparent,
                        shape: const CircleBorder(),
                        child: InkWell(
                          onTap: onCenterTap,
                          customBorder: const CircleBorder(),
                          child: Container(
                            width: 56,
                            height: 56,
                            decoration: BoxDecoration(
                              shape: BoxShape.circle,
                              color: AppColors.primary,
                              boxShadow: [
                                BoxShadow(
                                  color: AppColors.primary.withValues(
                                    alpha: 0.25,
                                  ),
                                  blurRadius: 16,
                                  offset: const Offset(0, 6),
                                ),
                              ],
                            ),
                            child: const Icon(
                              Icons.handyman_rounded,
                              color: AppColors.onPrimary,
                              size: 26,
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
                _NavItem(
                  icon: Icons.bookmark_outline_rounded,
                  activeIcon: Icons.bookmark_rounded,
                  label: 'nav.bookmarks'.tr(),
                  isSelected:
                      selectedTab == HomeTab.bookmarks ||
                      selectedTab == HomeTab.history,
                  onTap: () => onSelectTab(HomeTab.bookmarks),
                ),
                _NavItem(
                  icon: Icons.person_outline_rounded,
                  activeIcon: Icons.person_rounded,
                  label: 'nav.settings'.tr(),
                  isSelected: selectedTab == HomeTab.settings,
                  onTap: () => onSelectTab(HomeTab.settings),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _NavItem extends StatelessWidget {
  final IconData icon;
  final IconData activeIcon;
  final String label;
  final bool isSelected;
  final VoidCallback onTap;

  const _NavItem({
    required this.icon,
    required this.activeIcon,
    required this.label,
    required this.isSelected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final color = isSelected
        ? AppColors.primaryOnDark
        : AppColors.textSecondary;

    return Expanded(
      child: Semantics(
        button: true,
        selected: isSelected,
        label: label,
        onTap: onTap,
        excludeSemantics: true,
        child: Material(
          color: Colors.transparent,
          child: InkWell(
            onTap: onTap,
            borderRadius: BorderRadius.circular(16),
            child: SizedBox(
              height: 60,
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  AnimatedContainer(
                    duration: const Duration(milliseconds: 150),
                    width: isSelected ? 24 : 0,
                    height: 3,
                    margin: const EdgeInsets.only(bottom: 5),
                    decoration: BoxDecoration(
                      color: isSelected
                          ? AppColors.primaryOnDark
                          : Colors.transparent,
                      borderRadius: BorderRadius.circular(999),
                    ),
                  ),
                  Icon(isSelected ? activeIcon : icon, color: color, size: 24),
                  const SizedBox(height: 3),
                  Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: color,
                      fontSize: 12,
                      fontWeight: isSelected
                          ? FontWeight.w600
                          : FontWeight.w400,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
