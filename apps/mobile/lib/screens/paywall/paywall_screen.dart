import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:purchases_flutter/purchases_flutter.dart';
import '../../core/theme/app_colors.dart';
import '../../core/routes/app_routes.dart';
import '../../models/plan.dart';
import '../../services/plans_service.dart';
import '../../services/revenuecat_service.dart';
import '../../providers/user_provider.dart';

/// Provider that fetches active plans from the admin backend.
final backendPlansProvider = FutureProvider<List<Plan>?>((ref) async {
  final service = PlansService();
  try {
    return await service.getActivePlans();
  } finally {
    service.dispose();
  }
});

class PaywallScreen extends ConsumerStatefulWidget {
  const PaywallScreen({super.key});

  @override
  ConsumerState<PaywallScreen> createState() => _PaywallScreenState();
}

class _PaywallScreenState extends ConsumerState<PaywallScreen> {
  Offerings? _offerings;
  Package? _selectedPackage;
  bool _isLoading = true;
  bool _isPurchasing = false;
  String? _error;
  List<Plan> _backendPlans = [];

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  Future<void> _loadData() async {
    // Fetch backend plans and RevenueCat offerings in parallel
    final backendPlansFuture = _fetchBackendPlans();
    final offeringsFuture = RevenueCatService.instance.getOfferings();

    try {
      final results = await Future.wait([backendPlansFuture, offeringsFuture]);
      if (!mounted) return;

      setState(() {
        _backendPlans = results[0] as List<Plan>;
        _offerings = results[1] as Offerings?;
        _selectedPackage = RevenueCatService.instance.getDefaultPackage(
          _offerings,
        );
        _isLoading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _isLoading = false;
        _error = 'paywall.loadingFailed'.tr();
      });
    }
  }

  Future<List<Plan>> _fetchBackendPlans() async {
    final service = PlansService();
    try {
      return await service.getActivePlans() ?? [];
    } finally {
      service.dispose();
    }
  }

  Future<void> _purchase() async {
    if (_selectedPackage == null || _isPurchasing) return;

    setState(() {
      _isPurchasing = true;
      _error = null;
    });

    try {
      final success = await RevenueCatService.instance.purchase(_selectedPackage!);
      if (!mounted) return;
      if (success) {
        // The webhook will set the `isPremium` custom claim on the user.
        // Force-refresh the ID token so the next Firestore read sees the
        // fast-path claim instead of taking the user-doc fallback path.
        await ref.read(userProfileServiceProvider).refreshIdToken();
      }
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('paywall.successUpgrade'.tr()),
          backgroundColor: Colors.green,
        ),
      );
      Navigator.of(context).pop(true);
    } on PlatformException catch (e) {
      if (!mounted) return;
      final isCancelled =
          e.code == 'USER_CANCELLED' ||
          e.message?.toLowerCase().contains('cancel') == true;
      if (!isCancelled) {
        setState(() {
          _error = 'paywall.purchaseError'.tr(
            namedArgs: {'msg': e.message ?? ''},
          );
          _isPurchasing = false;
        });
      } else {
        setState(() => _isPurchasing = false);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _error = 'paywall.genericError'.tr(namedArgs: {'err': e.toString()});
        _isPurchasing = false;
      });
    }
  }

  Future<void> _restore() async {
    setState(() => _isPurchasing = true);

    final restored = await RevenueCatService.instance.restore();

    if (!mounted) return;

    setState(() => _isPurchasing = false);

    if (restored) {
      // Same as _purchase: pull the fresh `isPremium` claim into the
      // current ID token so the next article read uses the fast path.
      await ref.read(userProfileServiceProvider).refreshIdToken();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('paywall.successRestore'.tr()),
          backgroundColor: Colors.green,
        ),
      );
      Navigator.of(context).pop(true);
    } else {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text('paywall.noRestore'.tr()),
          backgroundColor: Colors.orange,
        ),
      );
    }
  }

  static const _privacyPolicyUrl = String.fromEnvironment(
    'PRIVACY_POLICY_URL',
    defaultValue: '',
  );
  static const _termsOfServiceUrl = String.fromEnvironment(
    'TERMS_OF_SERVICE_URL',
    defaultValue: '',
  );

  Future<void> _openLegalUrl(String url, String fallbackRoute) async {
    if (url.isNotEmpty) {
      final uri = Uri.tryParse(url);
      if (uri != null && await canLaunchUrl(uri)) {
        await launchUrl(uri, mode: LaunchMode.externalApplication);
        return;
      }
    }
    if (mounted) Navigator.pushNamed(context, fallbackRoute);
  }

  void _openPrivacy() => _openLegalUrl(
    _privacyPolicyUrl,
    AppRoutes.privacyPolicy,
  );

  void _openTerms() => _openLegalUrl(
    _termsOfServiceUrl,
    AppRoutes.terms,
  );

  /// Match a RevenueCat package to a backend Plan by productId.
  Plan? _matchPlan(Package pkg) {
    final productId = pkg.storeProduct.identifier;
    try {
      return _backendPlans.firstWhere((p) => p.productId == productId);
    } catch (_) {
      return null;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bgPrimary,
      body: SafeArea(
        child: _isLoading
            ? _buildLoading()
            : _offerings == null
            ? _buildNoOfferings()
            : _buildContent(),
      ),
    );
  }

  Widget _buildLoading() {
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const CircularProgressIndicator(color: Colors.amber),
          const SizedBox(height: 16),
          Text(
            'paywall.loadingVip'.tr(),
            style: const TextStyle(color: Colors.white70),
          ),
        ],
      ),
    );
  }

  Widget _buildNoOfferings() {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(32),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(Icons.error_outline, color: Colors.amber, size: 56),
            const SizedBox(height: 16),
            Text(
              'paywall.loadErrorTitle'.tr(),
              style: const TextStyle(
                color: Colors.white,
                fontSize: 20,
                fontWeight: FontWeight.bold,
              ),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 8),
            Text(
              'paywall.loadErrorHint'.tr(),
              style: const TextStyle(color: Colors.white60),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 24),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: Colors.amber,
                foregroundColor: Colors.black,
                padding: const EdgeInsets.symmetric(
                  horizontal: 32,
                  vertical: 14,
                ),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(12),
                ),
              ),
              onPressed: () {
                setState(() => _isLoading = true);
                _loadData();
              },
              child: Text('common.retry'.tr()),
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildContent() {
    final packages = _offerings!.current?.availablePackages ?? [];

    return Column(
      children: [
        _buildHeader(),
        Expanded(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
            child: Column(
              children: [
                _buildBenefits(),
                const SizedBox(height: 20),
                if (packages.isNotEmpty) ...[
                  _buildPackageSelector(packages),
                  const SizedBox(height: 16),
                ],
                if (_error != null) _buildErrorBanner(),
                const SizedBox(height: 4),
                _buildPurchaseButton(),
                const SizedBox(height: 12),
                _buildFooter(),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildHeader() {
    // Find the featured plan from backend to show its name in header
    final featuredPlan = _backendPlans.where((p) => p.isFeatured).firstOrNull;

    return Container(
      padding: const EdgeInsets.fromLTRB(20, 24, 20, 20),
      child: Column(
        children: [
          Align(
            alignment: Alignment.centerRight,
            child: IconButton(
              icon: const Icon(Icons.close, color: Colors.white54),
              onPressed: () => Navigator.of(context).pop(),
            ),
          ),
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
            decoration: BoxDecoration(
              color: Colors.amber.withValues(alpha: 0.15),
              borderRadius: BorderRadius.circular(20),
              border: Border.all(color: Colors.amber.withValues(alpha: 0.4)),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.stars, color: Colors.amber, size: 16),
                const SizedBox(width: 6),
                Text(
                  'paywall.badgeVip'.tr(),
                  style: const TextStyle(
                    color: Colors.amber,
                    fontWeight: FontWeight.bold,
                    fontSize: 13,
                    letterSpacing: 1.2,
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          Text(
            featuredPlan != null
                ? 'paywall.unlockPlan'.tr(namedArgs: {'name': featuredPlan.name})
                : 'paywall.unlockDefault'.tr(),
            style: const TextStyle(
              color: Colors.white,
              fontSize: 24,
              fontWeight: FontWeight.bold,
              height: 1.3,
            ),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 8),
          Text(
            featuredPlan?.description ?? 'paywall.planDefaultDesc'.tr(),
            style: const TextStyle(
              color: Colors.white60,
              fontSize: 14,
              height: 1.5,
            ),
            textAlign: TextAlign.center,
          ),
        ],
      ),
    );
  }

  Widget _buildBenefits() {
    // Collect all unique features from backend plans, or fall back to hardcoded list
    final allFeatures = <String>{};
    for (final plan in _backendPlans) {
      for (final feature in plan.features) {
        allFeatures.add(feature);
      }
    }

    final benefits = allFeatures.isNotEmpty
        ? allFeatures.take(5).toList()
        : [
            'paywall.fallbackBenefit1'.tr(),
            'paywall.fallbackBenefit2'.tr(),
            'paywall.fallbackBenefit3'.tr(),
            'paywall.fallbackBenefit4'.tr(),
            'paywall.fallbackBenefit5'.tr(),
          ];

    final benefitIcons = [
      Icons.construction,
      Icons.electrical_services,
      Icons.download_outlined,
      Icons.history,
      Icons.offline_bolt_outlined,
    ];

    return Container(
      decoration: BoxDecoration(
        color: AppColors.bgCard,
        borderRadius: BorderRadius.circular(20),
      ),
      child: Column(
        children: [
          for (int i = 0; i < benefits.length; i++) ...[
            _BenefitRow(
              icon: benefitIcons[i % benefitIcons.length],
              title: benefits[i],
            ),
            if (i != benefits.length - 1)
              const Divider(color: AppColors.divider, height: 1, indent: 60),
          ],
        ],
      ),
    );
  }

  Widget _buildPackageSelector(List<Package> packages) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          'paywall.selectPackage'.tr(),
          style: const TextStyle(
            color: Colors.white,
            fontWeight: FontWeight.bold,
            fontSize: 15,
          ),
        ),
        const SizedBox(height: 10),
        ...packages.map((pkg) {
          final isSelected = _selectedPackage?.identifier == pkg.identifier;
          final price = pkg.storeProduct.priceString;
          final intro = pkg.storeProduct.introductoryPrice;
          final plan = _matchPlan(pkg);

          // Determine period label from matched plan or RevenueCat package
          String periodLabel;
          if (plan != null) {
            periodLabel = plan.periodLabel;
          } else {
            periodLabel = _packagePeriod(pkg.packageType);
          }

          // Determine badge and theme from matched plan
          final badge = plan?.badge ??
              (pkg.packageType == PackageType.annual
                  ? 'paywall.saveBadge'.tr()
                  : null);
          final theme = plan?.theme ?? PlanTheme.blue;
          final themeColor = _themeColor(theme);

          return GestureDetector(
            onTap: () => setState(() => _selectedPackage = pkg),
            child: Container(
              margin: const EdgeInsets.only(bottom: 8),
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(
                color: isSelected
                    ? themeColor.withValues(alpha: 0.12)
                    : AppColors.bgCard,
                borderRadius: BorderRadius.circular(16),
                border: Border.all(
                  color: isSelected ? themeColor : AppColors.divider,
                  width: isSelected ? 2 : 1,
                ),
              ),
              child: Row(
                children: [
                  // Radio indicator
                  Container(
                    width: 22,
                    height: 22,
                    decoration: BoxDecoration(
                      shape: BoxShape.circle,
                      border: Border.all(
                        color: isSelected ? themeColor : Colors.white38,
                        width: 2,
                      ),
                    ),
                    child: isSelected
                        ? Center(
                            child: Container(
                              width: 12,
                              height: 12,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: themeColor,
                              ),
                            ),
                          )
                        : null,
                  ),
                  const SizedBox(width: 14),

                  // Plan info
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Flexible(
                              child: Text(
                                plan?.name ?? _packageLabel(pkg.packageType),
                                style: TextStyle(
                                  color: isSelected ? themeColor : Colors.white,
                                  fontWeight: FontWeight.bold,
                                  fontSize: 14,
                                ),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            if (badge != null) ...[
                              const SizedBox(width: 6),
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 6,
                                  vertical: 1,
                                ),
                                decoration: BoxDecoration(
                                  color: themeColor.withValues(alpha: 0.15),
                                  borderRadius: BorderRadius.circular(6),
                                ),
                                child: Text(
                                  badge,
                                  style: TextStyle(
                                    color: themeColor,
                                    fontSize: 9,
                                    fontWeight: FontWeight.bold,
                                  ),
                                ),
                              ),
                            ] else if (plan?.isFeatured == true) ...[
                              const SizedBox(width: 6),
                              Container(
                                padding: const EdgeInsets.symmetric(
                                  horizontal: 6,
                                  vertical: 1,
                                ),
                                decoration: BoxDecoration(
                                  color: themeColor.withValues(alpha: 0.15),
                                  borderRadius: BorderRadius.circular(6),
                                ),
                              child: Text(
                                'paywall.popularBadge'.tr(),
                                style: const TextStyle(
                                  color: Colors.amber,
                                  fontSize: 9,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              ),
                            ],
                          ],
                        ),
                        const SizedBox(height: 2),
                        Text(
                          periodLabel,
                          style: const TextStyle(
                            color: Colors.white54,
                            fontSize: 12,
                          ),
                        ),
                      ],
                    ),
                  ),

                  // Price
                  const SizedBox(width: 12),
                  OutlinedButton(
                    onPressed: _isPurchasing
                        ? null
                        : () {
                            setState(() => _selectedPackage = pkg);
                            _purchase();
                          },
                    style: OutlinedButton.styleFrom(
                      foregroundColor: themeColor,
                      side: BorderSide(color: themeColor.withValues(alpha: 0.6)),
                      padding: const EdgeInsets.symmetric(horizontal: 10),
                      minimumSize: const Size(0, 36),
                    ),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.end,
                      children: [
                        Text(
                          price,
                          style: TextStyle(
                            color: isSelected ? themeColor : Colors.white,
                            fontWeight: FontWeight.bold,
                            fontSize: 14,
                          ),
                        ),
                        if (intro != null)
                          Text(
                            intro.priceString,
                            style: const TextStyle(
                              color: Colors.white38,
                              fontSize: 10,
                              decoration: TextDecoration.lineThrough,
                            ),
                          ),
                        const SizedBox(height: 3),
                        Text(
                          'paywall.subscribe'.tr(),
                          style: const TextStyle(
                            fontSize: 11,
                            fontWeight: FontWeight.bold,
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          );
        }),
      ],
    );
  }

  Widget _buildPurchaseButton() {
    final pkg = _selectedPackage;
    final price = pkg?.storeProduct.priceString ?? '';
    final hasIntro = pkg?.storeProduct.introductoryPrice != null;

    return SizedBox(
      width: double.infinity,
      height: 56,
      child: ElevatedButton(
        style: ElevatedButton.styleFrom(
          backgroundColor: Colors.amber,
          foregroundColor: Colors.black,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(16),
          ),
          elevation: 0,
        ),
        onPressed: _isPurchasing || pkg == null ? null : _purchase,
        child: _isPurchasing
            ? const SizedBox(
                width: 22,
                height: 22,
                child: CircularProgressIndicator(
                  strokeWidth: 2.5,
                  color: Colors.black54,
                ),
              )
            : RichText(
                textAlign: TextAlign.center,
                text: TextSpan(
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.bold,
                  ),
                  children: [
                    TextSpan(
                      text: hasIntro
                          ? 'paywall.tryAndSubscribe'.tr()
                          : 'paywall.subscribeVip'.tr(),
                    ),
                    TextSpan(
                      text: price.isNotEmpty ? '($price)' : '',
                      style: const TextStyle(fontSize: 13),
                    ),
                  ],
                ),
              ),
      ),
    );
  }

  Widget _buildFooter() {
    return Column(
      children: [
        TextButton.icon(
          onPressed: _isPurchasing ? null : _restore,
          icon: const Icon(Icons.restore, color: Colors.white54, size: 18),
          label: Text(
            'paywall.restore'.tr(),
            style: const TextStyle(color: Colors.white54, fontSize: 13),
          ),
        ),
        const SizedBox(height: 4),
        Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            GestureDetector(
              onTap: _openPrivacy,
              child: Text(
                'paywall.privacyPolicy'.tr(),
                style: const TextStyle(color: Colors.white38, fontSize: 11),
              ),
            ),
            const Text(
              '  •  ',
              style: TextStyle(color: Colors.white24, fontSize: 11),
            ),
            GestureDetector(
              onTap: _openTerms,
              child: Text(
                'paywall.termsOfService'.tr(),
                style: const TextStyle(color: Colors.white38, fontSize: 11),
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Text(
          'paywall.footerNote'.tr(),
          style: const TextStyle(color: Colors.white24, fontSize: 11),
          textAlign: TextAlign.center,
        ),
      ],
    );
  }

  Widget _buildErrorBanner() {
    return Container(
      padding: const EdgeInsets.all(12),
      margin: const EdgeInsets.only(bottom: 12),
      decoration: BoxDecoration(
        color: Colors.red.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.red.withValues(alpha: 0.3)),
      ),
      child: Row(
        children: [
          const Icon(Icons.error_outline, color: Colors.redAccent, size: 18),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              _error!,
              style: const TextStyle(color: Colors.redAccent, fontSize: 13),
            ),
          ),
        ],
      ),
    );
  }

  Color _themeColor(PlanTheme theme) {
    switch (theme) {
      case PlanTheme.gold:
        return Colors.amber;
      case PlanTheme.purple:
        return Colors.deepPurpleAccent;
      case PlanTheme.blue:
        return Colors.lightBlueAccent;
    }
  }

  String _packageLabel(PackageType type) {
    switch (type) {
      case PackageType.weekly:
        return 'paywall.packageWeekly'.tr();
      case PackageType.monthly:
        return 'paywall.packageMonthly'.tr();
      case PackageType.twoMonth:
        return 'paywall.packageTwoMonth'.tr();
      case PackageType.threeMonth:
        return 'paywall.packageThreeMonth'.tr();
      case PackageType.sixMonth:
        return 'paywall.packageSixMonth'.tr();
      case PackageType.annual:
        return 'paywall.packageAnnual'.tr();
      case PackageType.lifetime:
        return 'paywall.packageLifetime'.tr();
      case PackageType.custom:
        return 'paywall.packageCustom'.tr();
      case PackageType.unknown:
        return 'paywall.packageUnknown'.tr();
    }
  }

  String _packagePeriod(PackageType type) {
    switch (type) {
      case PackageType.weekly:
        return 'paywall.periodWeekly'.tr();
      case PackageType.monthly:
        return 'paywall.periodMonthly'.tr();
      case PackageType.twoMonth:
        return 'paywall.periodTwoMonth'.tr();
      case PackageType.threeMonth:
        return 'paywall.periodThreeMonth'.tr();
      case PackageType.sixMonth:
        return 'paywall.periodSixMonth'.tr();
      case PackageType.annual:
        return 'paywall.periodAnnual'.tr();
      case PackageType.lifetime:
        return 'paywall.periodLifetime'.tr();
      case PackageType.custom:
      case PackageType.unknown:
        return '';
    }
  }
}

// ─── Benefit row widget ────────────────────────────────────────────────────────

class _BenefitRow extends StatelessWidget {
  final IconData icon;
  final String title;

  const _BenefitRow({required this.icon, required this.title});

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      child: Row(
        children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(
              color: Colors.amber.withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Icon(icon, color: Colors.amber, size: 20),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Text(
              title,
              style: const TextStyle(
                color: Colors.white,
                fontWeight: FontWeight.w600,
                fontSize: 14,
              ),
            ),
          ),
          const Icon(Icons.check_circle, color: Colors.amber, size: 20),
        ],
      ),
    );
  }
}
