import 'dart:async';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:easy_localization/easy_localization.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:local_auth/local_auth.dart';

import '../../screens/login/login_screen.dart';
import '../../services/auth_service.dart';
import '../routes/app_routes.dart';
import '../theme/app_colors.dart';

class AppLockEnabledNotifier extends Notifier<bool> {
  @override
  bool build() => false;

  void setEnabled(bool value) {
    state = value;
  }
}

/// Shared in-memory cache of whether biometric lock is enabled for the
/// current signed-in user. Kept in sync by AppLockGate, HomeScreen Settings,
/// and AuthService.signOutAll so relock on resume never leaks a frame.
final appLockEnabledProvider = NotifierProvider<AppLockEnabledNotifier, bool>(
  AppLockEnabledNotifier.new,
);

/// App-level biometric lock gate mounted inside `MaterialApp.builder`.
/// Covers the entire Navigator stack so no nested route leaks when returning
/// from background or during logout.
class AppLockGate extends ConsumerStatefulWidget {
  final Widget child;
  final GlobalKey<NavigatorState> navigatorKey;

  const AppLockGate({
    super.key,
    required this.child,
    required this.navigatorKey,
  });

  @override
  ConsumerState<AppLockGate> createState() => _AppLockGateState();
}

class _AppLockGateState extends ConsumerState<AppLockGate>
    with WidgetsBindingObserver {
  static const _relockTimeout = Duration(seconds: 30);

  final _storage = const FlutterSecureStorage();
  final _localAuth = LocalAuthentication();
  final _pausedWatch = Stopwatch();
  DateTime? _pausedAtWall;

  StreamSubscription<User?>? _authSub;
  bool _lockReady = false;
  bool _isLocked = false;
  bool _authInFlight = false;
  bool _isSigningOut = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _authSub = FirebaseAuth.instance.authStateChanges().listen((user) async {
      if (_isSigningOut) return;
      final notifier = ref.read(appLockEnabledProvider.notifier);
      if (user == null || user.isAnonymous) {
        notifier.setEnabled(false);
        if (mounted && _isLocked) {
          setState(() => _isLocked = false);
        }
        return;
      }
      final enabled = await _shouldRequireLock();
      if (mounted) {
        notifier.setEnabled(enabled);
      }
    });
    _checkInitialLock();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _authSub?.cancel();
    _pausedWatch.stop();
    super.dispose();
  }

  Future<bool> _shouldRequireLock() async {
    if (kIsWeb) return false;
    final user = FirebaseAuth.instance.currentUser;
    if (user == null || user.isAnonymous) return false;

    final enabled = await _storage.read(
      key: AuthService.biometricKey(user.uid),
    );
    if (enabled != 'true') return false;

    final canCheck =
        await _localAuth.canCheckBiometrics ||
        await _localAuth.isDeviceSupported();
    return canCheck;
  }

  void _engageLockSync() {
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() => _isLocked = true);
  }

  Future<void> _checkInitialLock() async {
    if (kIsWeb) {
      setState(() {
        _isLocked = false;
        _lockReady = true;
      });
      return;
    }
    bool timedOut = false;
    try {
      final check = _shouldRequireLock();
      final shouldLock = await check.timeout(
        const Duration(seconds: 3),
        onTimeout: () {
          timedOut = true;
          return false;
        },
      );
      if (!mounted) return;
      ref.read(appLockEnabledProvider.notifier).setEnabled(shouldLock);
      if (shouldLock) {
        FocusManager.instance.primaryFocus?.unfocus();
      }
      setState(() {
        _isLocked = shouldLock;
        _lockReady = true;
      });
      if (shouldLock) {
        await _authenticate();
      } else if (timedOut) {
        // Apply late storage/local_auth result if startup timed out.
        unawaited(
          check
              .then((lateShouldLock) async {
                if (lateShouldLock && mounted && !_isLocked && !_authInFlight) {
                  ref.read(appLockEnabledProvider.notifier).setEnabled(true);
                  _engageLockSync();
                  await _authenticate();
                }
              })
              .catchError((_) {}),
        );
      }
    } catch (e) {
      debugPrint('AppLockGate init error: $e');
      if (!mounted) return;
      setState(() {
        _isLocked = false;
        _lockReady = true;
      });
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    // Ignore pause/resume events triggered by the system biometric dialog itself.
    if (_authInFlight) return;

    if (state == AppLifecycleState.paused) {
      _pausedAtWall = DateTime.now();
      _pausedWatch
        ..reset()
        ..start();
    } else if (state == AppLifecycleState.resumed) {
      final pausedAtWall = _pausedAtWall;
      final mono = _pausedWatch.elapsed;
      _pausedWatch
        ..stop()
        ..reset();
      _pausedAtWall = null;

      if (pausedAtWall == null) return;

      final wall = DateTime.now().difference(pausedAtWall);
      // Max of monotonic and wall-clock durations handles both Android deep sleep
      // (where Stopwatch pauses) and system clock rollback (where wall < 0).
      final away = mono > wall ? mono : wall;

      if (away >= _relockTimeout) {
        final cachedEnabled = ref.read(appLockEnabledProvider);
        if (cachedEnabled && !_isLocked && mounted) {
          _engageLockSync();
        }
        _relockIfEnabled();
      }
    }
  }

  Future<void> _relockIfEnabled() async {
    if (_authInFlight) return;
    try {
      final shouldLock = await _shouldRequireLock();
      if (!mounted) return;
      ref.read(appLockEnabledProvider.notifier).setEnabled(shouldLock);

      if (!shouldLock) {
        if (_isLocked) setState(() => _isLocked = false);
        return;
      }

      if (!_isLocked) {
        _engageLockSync();
      }
      await _authenticate();
    } catch (e) {
      debugPrint('AppLockGate relock error: $e');
    }
  }

  Future<void> _authenticate() async {
    if (_authInFlight) return;
    _authInFlight = true;

    try {
      final didAuthenticate = await _localAuth.authenticate(
        localizedReason: 'home.lockedFingerprint'.tr(),
        options: const AuthenticationOptions(
          biometricOnly: false,
          stickyAuth: true,
        ),
      );
      if (didAuthenticate && mounted) {
        setState(() => _isLocked = false);
      }
    } on PlatformException catch (e) {
      debugPrint('AppLockGate PlatformException: ${e.code} - ${e.message}');
      // Only unlock when device genuinely has no enrollment/passcode configured.
      if (e.code == 'NotEnrolled' || e.code == 'PasscodeNotSet') {
        if (mounted) setState(() => _isLocked = false);
      }
    } catch (e) {
      debugPrint('AppLockGate auth error: $e');
    } finally {
      _authInFlight = false;
      _pausedAtWall = null;
      _pausedWatch
        ..stop()
        ..reset();
    }
  }

  Future<void> _signOutFromLock() async {
    if (_isSigningOut) return;
    _isSigningOut = true;
    final container = ProviderScope.containerOf(context);
    try {
      await AuthService.signOutAll(container);

      // Push Login with zero-duration transition BEFORE dropping the lock overlay
      // so the previous Home route never flashes during a route animation.
      widget.navigatorKey.currentState?.pushAndRemoveUntil(
        PageRouteBuilder(
          settings: const RouteSettings(name: AppRoutes.login),
          pageBuilder: (_, _, _) => const LoginScreen(),
          transitionDuration: Duration.zero,
          reverseTransitionDuration: Duration.zero,
        ),
        (route) => false,
      );
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _isSigningOut = false;
        if (mounted) {
          setState(() => _isLocked = false);
        }
      });
    } catch (e) {
      _isSigningOut = false;
      debugPrint('AppLockGate signOut error: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Không thể đăng xuất lúc này. Vui lòng thử lại.'),
          ),
        );
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final hideUnderlying = !_lockReady || _isLocked;

    return Stack(
      children: [
        ExcludeFocus(
          excluding: hideUnderlying,
          child: ExcludeSemantics(
            excluding: hideUnderlying,
            child: widget.child,
          ),
        ),
        if (!_lockReady)
          const Positioned.fill(child: ColoredBox(color: AppColors.bg))
        else if (_isLocked)
          Positioned.fill(
            child: Scaffold(
              backgroundColor: AppColors.bg,
              body: Center(
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 24),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Container(
                        padding: const EdgeInsets.all(24),
                        decoration: BoxDecoration(
                          shape: BoxShape.circle,
                          color: AppColors.surface,
                          border: Border.all(color: AppColors.elevated),
                        ),
                        child: const Icon(
                          Icons.lock_outline_rounded,
                          color: AppColors.textSecondary,
                          size: 56,
                        ),
                      ),
                      const SizedBox(height: 32),
                      Text(
                        'home.lockedTitle'.tr(),
                        style: const TextStyle(
                          color: AppColors.text,
                          fontSize: 22,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        'home.lockedSubtitle'.tr(),
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          color: AppColors.textSecondary,
                          fontSize: 14,
                        ),
                      ),
                      const SizedBox(height: 48),
                      Semantics(
                        button: true,
                        label: 'home.lockedFingerprint'.tr(),
                        child: InkWell(
                          onTap: _authenticate,
                          borderRadius: BorderRadius.circular(999),
                          child: Container(
                            width: 84,
                            height: 84,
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
                              Icons.fingerprint_rounded,
                              color: Colors.white,
                              size: 42,
                            ),
                          ),
                        ),
                      ),
                      const SizedBox(height: 40),
                      TextButton.icon(
                        icon: const Icon(Icons.logout_rounded, size: 18),
                        label: Text(
                          'home.loginOther'.tr(),
                          style: const TextStyle(fontWeight: FontWeight.w600),
                        ),
                        style: TextButton.styleFrom(
                          foregroundColor: AppColors.primaryOnDark,
                          minimumSize: const Size(48, 48),
                        ),
                        onPressed: _signOutFromLock,
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
      ],
    );
  }
}
