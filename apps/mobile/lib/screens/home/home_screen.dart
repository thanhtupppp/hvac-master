import 'package:easy_localization/easy_localization.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/routes/app_routes.dart';
import '../../core/theme/app_colors.dart';
import '../../providers/user_provider.dart';
import '../../services/app_update_service.dart';
import '../../services/device_guard_service.dart';
import '../login/account_locked_screen.dart';
import 'widgets/bookmarks_tab.dart';
import 'widgets/history_tab.dart';
import 'widgets/hvac_bottom_nav.dart';
import 'widgets/latest_articles_section.dart';
import 'widgets/popular_articles_section.dart';
import 'widgets/search_tab.dart';
import 'widgets/settings_tab.dart';

class HomeScreen extends ConsumerStatefulWidget {
  const HomeScreen({super.key});

  @override
  ConsumerState<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends ConsumerState<HomeScreen> {
  HomeTab _selectedTab = HomeTab.home;
  final Set<HomeTab> _visitedTabs = {HomeTab.home};
  final _searchFocusNode = FocusNode();
  bool _deviceBlocked = false;
  String? _lockMessage;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        AppUpdateService.checkForUpdate(context);
        _verifyDeviceLimit();
      }
    });
  }

  Future<void> _verifyDeviceLimit() async {
    final res = await DeviceGuardService.verifyCurrentDevice();
    if (!mounted) return;
    if (!res.allowed) {
      setState(() {
        _deviceBlocked = true;
        _lockMessage = res.message;
      });
    }
  }

  @override
  void dispose() {
    _searchFocusNode.dispose();
    super.dispose();
  }

  void _selectTab(HomeTab tab) {
    setState(() {
      _visitedTabs.add(tab);
      _selectedTab = tab;
    });
    if (tab == HomeTab.search) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _searchFocusNode.requestFocus();
      });
    } else {
      _searchFocusNode.unfocus();
    }
  }

  String _getGreeting() {
    final hour = DateTime.now().hour;
    if (hour < 12) return 'home.greetingMorning'.tr();
    if (hour < 18) return 'home.greetingAfternoon'.tr();
    return 'home.greetingEvening'.tr();
  }

  String _initialsFromName(String name) {
    final trimmed = name.trim();
    if (trimmed.isEmpty) return '?';
    return trimmed.characters.take(2).toString().toUpperCase();
  }

  @override
  Widget build(BuildContext context) {
    final profile = ref.watch(userProfileProvider).value;
    final isDisabled = profile?.status == 'disabled';
    if (_deviceBlocked || isDisabled) {
      return AccountLockedScreen(message: _lockMessage);
    }

    return PopScope(
      canPop: _selectedTab == HomeTab.home,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) {
          _selectTab(HomeTab.home);
        }
      },
      child: Scaffold(
        backgroundColor: AppColors.bg,
        body: SafeArea(
          child: IndexedStack(
            index: _selectedTab.index,
            children: [
              _buildDashboardTab(),
              _visitedTabs.contains(HomeTab.search)
                  ? SearchTab(
                      focusNode: _searchFocusNode,
                      onBack: () => _selectTab(HomeTab.home),
                    )
                  : const SizedBox.shrink(),
              _visitedTabs.contains(HomeTab.bookmarks)
                  ? BookmarksTab(onBack: () => _selectTab(HomeTab.home))
                  : const SizedBox.shrink(),
              _visitedTabs.contains(HomeTab.history)
                  ? HistoryTab(onBack: () => _selectTab(HomeTab.home))
                  : const SizedBox.shrink(),
              _visitedTabs.contains(HomeTab.settings)
                  ? const SettingsTab()
                  : const SizedBox.shrink(),
            ],
          ),
        ),
        bottomNavigationBar: HvacBottomNav(
          selectedTab: _selectedTab,
          onSelectTab: _selectTab,
          onCenterTap: () => Navigator.pushNamed(context, AppRoutes.tools),
        ),
      ),
    );
  }

  Widget _buildDashboardTab() {
    final userAsync = ref.watch(userProfileProvider);
    final userModel = userAsync.asData?.value;

    final displayName =
        (userModel?.displayName.trim().isNotEmpty == true
            ? userModel!.displayName.trim()
            : null) ??
        (FirebaseAuth.instance.currentUser?.displayName?.trim().isNotEmpty ==
                true
            ? FirebaseAuth.instance.currentUser!.displayName!.trim()
            : null) ??
        (FirebaseAuth.instance.currentUser?.email?.split('@').first) ??
        'home.techDefaultName'.tr();

    final avatarText = _initialsFromName(displayName);

    return CustomScrollView(
      physics: const BouncingScrollPhysics(),
      slivers: [
        // Header Row (24px padding)
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(24, 20, 24, 8),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        _getGreeting(),
                        style: const TextStyle(
                          color: AppColors.textSecondary,
                          fontSize: 13,
                          fontWeight: FontWeight.w400,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        displayName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: AppColors.text,
                          fontSize: 24,
                          fontWeight: FontWeight.w700,
                          letterSpacing: -0.3,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 16),
                Semantics(
                  button: true,
                  label: 'home.personalInfoCta'.tr(),
                  child: InkWell(
                    onTap: () =>
                        Navigator.pushNamed(context, AppRoutes.profile),
                    borderRadius: BorderRadius.circular(999),
                    child: Stack(
                      alignment: Alignment.bottomRight,
                      children: [
                        Container(
                          width: 48,
                          height: 48,
                          decoration: BoxDecoration(
                            shape: BoxShape.circle,
                            color: AppColors.primarySoft,
                            border: Border.all(
                              color: AppColors.primary.withValues(alpha: 0.4),
                              width: 1.5,
                            ),
                          ),
                          child: Center(
                            child: Text(
                              avatarText,
                              style: const TextStyle(
                                color: AppColors.primaryOnDark,
                                fontWeight: FontWeight.w700,
                                fontSize: 16,
                              ),
                            ),
                          ),
                        ),
                        if (userModel?.isPremium == true)
                          Container(
                            padding: const EdgeInsets.all(3),
                            decoration: const BoxDecoration(
                              color: AppColors.warning,
                              shape: BoxShape.circle,
                            ),
                            child: const Icon(
                              Icons.stars_rounded,
                              color: Colors.black,
                              size: 10,
                            ),
                          ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),

        // Search Bar (h=56, radius 16, bg surface, borderless)
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 16),
            child: InkWell(
              borderRadius: BorderRadius.circular(16),
              onTap: () => _selectTab(HomeTab.search),
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                height: 56,
                decoration: BoxDecoration(
                  color: AppColors.surface,
                  borderRadius: BorderRadius.circular(16),
                ),
                child: Row(
                  children: [
                    const Icon(
                      Icons.search_rounded,
                      color: AppColors.textSecondary,
                      size: 22,
                    ),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Text(
                        'home.searchHint'.tr(),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: AppColors.hint,
                          fontSize: 15,
                          fontWeight: FontWeight.w400,
                        ),
                      ),
                    ),
                    Container(
                      width: 36,
                      height: 36,
                      decoration: const BoxDecoration(
                        color: AppColors.primarySoft,
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(
                        Icons.tune_rounded,
                        color: AppColors.primaryOnDark,
                        size: 18,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),

        // VIP Upgrade Banner for Free users (clear entry point on Dashboard)
        if (userModel?.isPremium != true)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(24, 0, 24, 16),
              child: Material(
                color: AppColors.surface,
                borderRadius: BorderRadius.circular(18),
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: () => Navigator.pushNamed(context, AppRoutes.paywall),
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 16,
                      vertical: 14,
                    ),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(18),
                      border: Border.all(
                        color: AppColors.warning.withValues(alpha: 0.45),
                      ),
                      gradient: LinearGradient(
                        colors: [
                          AppColors.warning.withValues(alpha: 0.14),
                          AppColors.primary.withValues(alpha: 0.10),
                        ],
                        begin: Alignment.topLeft,
                        end: Alignment.bottomRight,
                      ),
                    ),
                    child: Row(
                      children: [
                        Container(
                          width: 42,
                          height: 42,
                          decoration: BoxDecoration(
                            color: AppColors.warning.withValues(alpha: 0.2),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: const Icon(
                            Icons.workspace_premium_rounded,
                            color: AppColors.warning,
                            size: 24,
                          ),
                        ),
                        const SizedBox(width: 12),
                        const Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                'Nâng cấp 1Fix VIP',
                                style: TextStyle(
                                  color: AppColors.text,
                                  fontSize: 15,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                              SizedBox(height: 2),
                              Text(
                                'Mở khóa toàn bộ mã lỗi, sơ đồ & PDF chuyên sâu',
                                style: TextStyle(
                                  color: AppColors.textSecondary,
                                  fontSize: 12,
                                ),
                                maxLines: 2,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(width: 10),
                        Container(
                          padding: const EdgeInsets.symmetric(
                            horizontal: 12,
                            vertical: 7,
                          ),
                          decoration: BoxDecoration(
                            color: AppColors.primary,
                            borderRadius: BorderRadius.circular(999),
                          ),
                          child: const Text(
                            'Nâng cấp',
                            style: TextStyle(
                              color: AppColors.onPrimary,
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),

        // Quick Actions Row
        SliverToBoxAdapter(
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 8),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                _buildQuickActionItem(
                  Icons.calculate_outlined,
                  'home.quickActionTools'.tr(),
                  AppColors.catBlue,
                  onTap: () => Navigator.pushNamed(context, AppRoutes.tools),
                ),
                _buildQuickActionItem(
                  Icons.search_rounded,
                  'home.quickActionLookup'.tr(),
                  AppColors.catOrange,
                  onTap: () => _selectTab(HomeTab.search),
                ),
                _buildQuickActionItem(
                  Icons.history_rounded,
                  'nav.history'.tr(),
                  AppColors.catYellow,
                  onTap: () => _selectTab(HomeTab.history),
                ),
                _buildQuickActionItem(
                  Icons.bookmark_outline_rounded,
                  'home.quickActionBookmarks'.tr(),
                  AppColors.success,
                  onTap: () => _selectTab(HomeTab.bookmarks),
                ),
              ],
            ),
          ),
        ),

        const SliverToBoxAdapter(child: LatestArticlesSection()),
        const SliverToBoxAdapter(child: PopularArticlesSection()),
        const SliverToBoxAdapter(child: SizedBox(height: 32)),
      ],
    );
  }

  Widget _buildQuickActionItem(
    IconData icon,
    String label,
    Color color, {
    required VoidCallback onTap,
  }) {
    return Expanded(
      child: Semantics(
        button: true,
        label: label,
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(16),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 4),
            child: Column(
              children: [
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(
                    color: AppColors.surface,
                    borderRadius: BorderRadius.circular(16),
                  ),
                  child: Center(
                    child: Container(
                      width: 40,
                      height: 40,
                      decoration: BoxDecoration(
                        color: color.withValues(alpha: 0.16),
                        borderRadius: BorderRadius.circular(12),
                      ),
                      child: Icon(icon, color: color, size: 22),
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  label,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: AppColors.textSecondary,
                    fontSize: 12,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
