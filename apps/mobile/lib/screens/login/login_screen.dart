import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:google_sign_in/google_sign_in.dart';
import 'package:local_auth/local_auth.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:email_validator/email_validator.dart';

import '../../core/theme/app_colors.dart';
import '../../core/routes/app_routes.dart';
import '../../core/widgets/brand_widgets.dart';
import '../../services/auth_service.dart';
import '../../services/revenuecat_service.dart';

class LoginScreen extends StatefulWidget {
  const LoginScreen({super.key});

  @override
  State<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends State<LoginScreen> {
  static const _deadTokenCodes = {
    'user-token-expired',
    'user-disabled',
    'user-not-found',
    'invalid-user-token',
  };

  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  final _emailFocus = FocusNode();
  final _passwordFocus = FocusNode();
  final _formKey = GlobalKey<FormState>();

  bool _obscurePassword = true;
  bool _isLoading = false;
  bool _isBiometricSupported = false;
  bool _isAuthenticatingBiometrics = false;
  String? _errorMessage;
  String? _infoMessage;

  final LocalAuthentication _localAuth = LocalAuthentication();
  final FirebaseAuth _auth = FirebaseAuth.instance;
  final _storage = const FlutterSecureStorage();

  bool get _isBusy => _isLoading || _isAuthenticatingBiometrics;

  void _setError(String? message) {
    if (!mounted) return;
    setState(() {
      _errorMessage = message;
      if (message != null) _infoMessage = null;
    });
  }

  void _setInfo(String? message) {
    if (!mounted) return;
    setState(() {
      _infoMessage = message;
      if (message != null) _errorMessage = null;
    });
  }

  void _setLoading(bool value) {
    if (!mounted) return;
    setState(() => _isLoading = value);
  }

  void _setBiometricsAuthenticating(bool value) {
    if (!mounted) return;
    setState(() => _isAuthenticatingBiometrics = value);
  }

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _initBiometrics();
    });
  }

  Future<void> _initBiometrics() async {
    if (kIsWeb) return;
    try {
      final supported = await _localAuth.isDeviceSupported();
      if (!mounted) return;
      setState(() => _isBiometricSupported = supported);

      if (!supported) return;

      final user = _auth.currentUser;
      final enabled = user != null && !user.isAnonymous
          ? await _storage.read(key: AuthService.biometricKey(user.uid))
          : null;
      if (enabled == 'true' && user != null && !user.isAnonymous) {
        await _authenticateBiometrics();
      }
    } catch (e) {
      debugPrint('Biometric init error: $e');
    }
  }

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    _emailFocus.dispose();
    _passwordFocus.dispose();
    super.dispose();
  }

  String _mapAuthError(FirebaseAuthException e) => switch (e.code) {
    'invalid-credential' ||
    'wrong-password' ||
    'user-not-found' => 'Email hoặc mật khẩu không đúng.',
    'too-many-requests' => 'Thử quá nhiều lần. Vui lòng đợi rồi thử lại.',
    'network-request-failed' => 'Không có kết nối mạng.',
    'user-disabled' => 'Tài khoản đã bị khóa.',
    'invalid-email' => 'Email không hợp lệ.',
    _ => 'Đăng nhập thất bại. Vui lòng thử lại.',
  };

  Future<UserCredential> _signInOrLink(AuthCredential credential) async {
    final current = _auth.currentUser;
    if (current != null && current.isAnonymous) {
      try {
        return await current.linkWithCredential(credential);
      } on FirebaseAuthException catch (e) {
        if (e.code == 'credential-already-in-use' ||
            e.code == 'email-already-in-use') {
          return await _auth.signInWithCredential(credential);
        }
        rethrow;
      }
    }
    return _auth.signInWithCredential(credential);
  }

  Future<void> _syncRevenueCat(User? user) async {
    try {
      await RevenueCatService.instance.onAuthStateChanged(user);
    } catch (e) {
      debugPrint('RevenueCat sync error: $e');
    }
  }

  Future<void> _loginWithEmail() async {
    if (_isLoading || _isAuthenticatingBiometrics) return;
    if (!_formKey.currentState!.validate()) return;

    FocusScope.of(context).unfocus();
    _setLoading(true);
    _setError(null);
    _setInfo(null);

    try {
      final email = _emailController.text.trim();
      final password = _passwordController.text;

      final credential = EmailAuthProvider.credential(
        email: email,
        password: password,
      );
      // Login screen always signs in (never silently registers via linkWithCredential).
      final result = await _auth.signInWithCredential(credential);
      await _syncRevenueCat(result.user);

      _popLogin();
    } on FirebaseAuthException catch (e) {
      _setError(_mapAuthError(e));
    } catch (e) {
      debugPrint('Email login error: $e');
      _setError('Đã có lỗi xảy ra. Vui lòng thử lại sau.');
    } finally {
      _setLoading(false);
    }
  }

  Future<void> _loginWithGoogle() async {
    if (_isLoading || _isAuthenticatingBiometrics) return;
    _setLoading(true);
    _setError(null);
    _setInfo(null);

    try {
      UserCredential result;

      if (kIsWeb) {
        // On Web (including iOS Safari PWA), Firebase Auth's signInWithPopup
        // avoids google_sign_in_web's missing idToken restriction.
        final provider = GoogleAuthProvider()
          ..setCustomParameters({'prompt': 'select_account'});
        final current = _auth.currentUser;
        if (current != null && current.isAnonymous) {
          try {
            result = await current.linkWithPopup(provider);
          } on FirebaseAuthException catch (e) {
            if (e.code == 'credential-already-in-use' ||
                e.code == 'email-already-in-use') {
              result = await _auth.signInWithPopup(provider);
            } else {
              rethrow;
            }
          }
        } else {
          result = await _auth.signInWithPopup(provider);
        }
      } else {
        final GoogleSignInAccount? googleUser = await GoogleSignIn().signIn();
        if (googleUser == null) {
          _setLoading(false);
          return;
        }

        final GoogleSignInAuthentication googleAuth =
            await googleUser.authentication;

        if (googleAuth.accessToken == null || googleAuth.idToken == null) {
          throw Exception('Google authentication failed: missing tokens');
        }

        final credential = GoogleAuthProvider.credential(
          accessToken: googleAuth.accessToken,
          idToken: googleAuth.idToken,
        );

        // OAuth intentionally links to anonymous users so new Google accounts
        // preserve guest data; existing Google accounts fall back to sign-in.
        result = await _signInOrLink(credential);
      }

      await _syncRevenueCat(result.user);

      _popLogin();
    } on FirebaseAuthException catch (e) {
      if (e.code == 'popup-closed-by-user' ||
          e.code == 'cancelled-popup-request') {
        _setLoading(false);
        return;
      }
      _setError(_mapAuthError(e));
    } catch (e, stackTrace) {
      debugPrint('Google Sign-In error: $e');
      debugPrint('$stackTrace');
      _setError('Đăng nhập Google thất bại hoặc không được hỗ trợ.');
    } finally {
      _setLoading(false);
    }
  }

  Future<void> _authenticateBiometrics() async {
    if (_isBusy) return;
    _setBiometricsAuthenticating(true);

    try {
      if (!_isBiometricSupported) {
        _setError('Thiết bị không hỗ trợ xác thực sinh trắc học.');
        return;
      }

      final user = _auth.currentUser;
      final enabled = user != null && !user.isAnonymous
          ? await _storage.read(key: AuthService.biometricKey(user.uid))
          : null;

      if (enabled != 'true' || user == null || user.isAnonymous) {
        _setError(
          'Vui lòng đăng nhập và bật sinh trắc học trong Cài đặt trước.',
        );
        return;
      }

      try {
        await user.getIdTokenResult(true);
      } on FirebaseAuthException catch (e) {
        if (_deadTokenCodes.contains(e.code)) {
          await _storage.delete(key: AuthService.biometricKey(user.uid));
          _setError('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
          return;
        }
        debugPrint('Biometric token refresh error (continuing): ${e.code}');
      } catch (e) {
        // Network error: allow local biometric unlock for offline use.
        debugPrint('Biometric token refresh offline error: $e');
      }

      final didAuthenticate = await _localAuth.authenticate(
        localizedReason: 'Vui lòng quét vân tay hoặc khuôn mặt để mở khóa',
        options: const AuthenticationOptions(
          biometricOnly: false,
          stickyAuth: true,
        ),
      );

      if (didAuthenticate) {
        _popLogin();
      }
    } catch (e) {
      debugPrint('Biometric auth error: $e');
      _setError('Lỗi trong quá trình xác thực sinh trắc học.');
    } finally {
      _setBiometricsAuthenticating(false);
    }
  }

  Future<void> _resetPassword() async {
    if (_isLoading || _isAuthenticatingBiometrics) return;
    final email = _emailController.text.trim();
    if (email.isEmpty || !EmailValidator.validate(email)) {
      _setError('Vui lòng nhập Email hợp lệ để khôi phục mật khẩu.');
      return;
    }

    _setLoading(true);
    _setError(null);
    _setInfo(null);

    try {
      await _auth.sendPasswordResetEmail(email: email);
      _setInfo('Đã gửi email khôi phục mật khẩu. Vui lòng kiểm tra hộp thư.');
    } on FirebaseAuthException catch (e) {
      _setError(_mapAuthError(e));
    } catch (e) {
      debugPrint('Reset password error: $e');
      _setError('Gửi email khôi phục thất bại. Vui lòng kiểm tra lại.');
    } finally {
      _setLoading(false);
    }
  }

  void _popLogin() {
    if (!mounted) return;
    if (Navigator.canPop(context)) {
      Navigator.pop(context, true);
    } else {
      Navigator.pushNamedAndRemoveUntil(
        context,
        AppRoutes.home,
        (route) => false,
      );
    }
  }

  Future<void> _skipLogin() async {
    if (_isLoading || _isAuthenticatingBiometrics) return;
    _setLoading(true);
    _setError(null);
    _setInfo(null);

    try {
      final result = await _auth.signInAnonymously();
      await _syncRevenueCat(result.user);
      _popLogin();
    } on FirebaseAuthException catch (e) {
      _setError(_mapAuthError(e));
    } catch (e) {
      debugPrint('Anonymous login error: $e');
      _setError('Đã có lỗi xảy ra. Vui lòng thử lại.');
    } finally {
      _setLoading(false);
    }
  }

  Widget _buildBanner({
    required String message,
    required Color color,
    required IconData icon,
  }) {
    return Semantics(
      liveRegion: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
        decoration: BoxDecoration(
          color: color.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: color.withValues(alpha: 0.4)),
        ),
        child: Row(
          children: [
            Icon(icon, color: color, size: 20),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                message,
                style: const TextStyle(color: AppColors.text, fontSize: 13),
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final canPop = Navigator.canPop(context);

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: canPop
          ? AppBar(
              backgroundColor: AppColors.bg,
              leading: IconButton(
                icon: const Icon(
                  Icons.arrow_back_rounded,
                  color: AppColors.text,
                ),
                onPressed: () => Navigator.pop(context),
              ),
            )
          : null,
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 460),
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
              child: AutofillGroup(
                child: Form(
                  key: _formKey,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      if (!canPop) const SizedBox(height: 24),

                      const BrandMark(),

                      const SizedBox(height: 32),

                      Semantics(
                        header: true,
                        child: const Text(
                          'Đăng nhập\ntài khoản',
                          style: TextStyle(
                            color: AppColors.text,
                            fontSize: 34,
                            fontWeight: FontWeight.w700,
                            height: 1.2,
                            letterSpacing: -0.5,
                          ),
                        ),
                      ),
                      const SizedBox(height: 10),
                      const Text(
                        'Hệ thống tra cứu mã lỗi & công cụ HVAC chuyên nghiệp',
                        style: TextStyle(
                          color: AppColors.textSecondary,
                          fontSize: 14,
                          fontWeight: FontWeight.w400,
                        ),
                      ),

                      const SizedBox(height: 32),

                      if (_errorMessage != null) ...[
                        _buildBanner(
                          message: _errorMessage!,
                          color: AppColors.error,
                          icon: Icons.error_outline_rounded,
                        ),
                        const SizedBox(height: 16),
                      ],

                      if (_infoMessage != null) ...[
                        _buildBanner(
                          message: _infoMessage!,
                          color: AppColors.success,
                          icon: Icons.check_circle_outline_rounded,
                        ),
                        const SizedBox(height: 16),
                      ],

                      // Email Field (local rebuild on focus via ListenableBuilder)
                      ListenableBuilder(
                        listenable: _emailFocus,
                        builder: (context, _) {
                          final focused = _emailFocus.hasFocus;
                          return TextFormField(
                            controller: _emailController,
                            focusNode: _emailFocus,
                            keyboardType: TextInputType.emailAddress,
                            textInputAction: TextInputAction.next,
                            autofillHints: const [AutofillHints.email],
                            onFieldSubmitted: (_) =>
                                _passwordFocus.requestFocus(),
                            style: const TextStyle(
                              color: AppColors.text,
                              fontSize: 15,
                              fontWeight: FontWeight.w500,
                            ),
                            decoration: InputDecoration(
                              hintText: 'Email',
                              fillColor: focused
                                  ? AppColors.primarySoft
                                  : AppColors.surface,
                              prefixIcon: Icon(
                                Icons.email_outlined,
                                color: focused
                                    ? AppColors.primaryOnDark
                                    : AppColors.textSecondary,
                                size: 20,
                              ),
                            ),
                            validator: (value) {
                              if (value == null || value.trim().isEmpty) {
                                return 'Vui lòng nhập Email';
                              }
                              if (!EmailValidator.validate(value.trim())) {
                                return 'Email không hợp lệ';
                              }
                              return null;
                            },
                          );
                        },
                      ),

                      const SizedBox(height: 16),

                      // Password Field (local rebuild on focus via ListenableBuilder)
                      ListenableBuilder(
                        listenable: _passwordFocus,
                        builder: (context, _) {
                          final focused = _passwordFocus.hasFocus;
                          return TextFormField(
                            controller: _passwordController,
                            focusNode: _passwordFocus,
                            obscureText: _obscurePassword,
                            textInputAction: TextInputAction.done,
                            autofillHints: const [AutofillHints.password],
                            onFieldSubmitted: (_) => _loginWithEmail(),
                            style: const TextStyle(
                              color: AppColors.text,
                              fontSize: 15,
                              fontWeight: FontWeight.w500,
                            ),
                            decoration: InputDecoration(
                              hintText: 'Mật khẩu',
                              fillColor: focused
                                  ? AppColors.primarySoft
                                  : AppColors.surface,
                              prefixIcon: Icon(
                                Icons.lock_outline_rounded,
                                color: focused
                                    ? AppColors.primaryOnDark
                                    : AppColors.textSecondary,
                                size: 20,
                              ),
                              suffixIcon: IconButton(
                                tooltip: _obscurePassword
                                    ? 'Hiện mật khẩu'
                                    : 'Ẩn mật khẩu',
                                icon: Icon(
                                  _obscurePassword
                                      ? Icons.visibility_outlined
                                      : Icons.visibility_off_outlined,
                                  color: focused
                                      ? AppColors.primaryOnDark
                                      : AppColors.textSecondary,
                                  size: 20,
                                ),
                                onPressed: () {
                                  setState(() {
                                    _obscurePassword = !_obscurePassword;
                                  });
                                },
                              ),
                            ),
                            validator: (value) {
                              if (value == null || value.isEmpty) {
                                return 'Vui lòng nhập mật khẩu';
                              }
                              return null;
                            },
                          );
                        },
                      ),

                      const SizedBox(height: 8),

                      Align(
                        alignment: Alignment.centerRight,
                        child: TextButton(
                          onPressed: _isBusy ? null : _resetPassword,
                          style: TextButton.styleFrom(
                            foregroundColor: AppColors.primaryOnDark,
                            minimumSize: const Size(48, 48),
                          ),
                          child: const Text(
                            'Quên mật khẩu?',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w600,
                            ),
                          ),
                        ),
                      ),

                      const SizedBox(height: 16),

                      PrimaryButton(
                        label: 'Đăng nhập',
                        isLoading: _isLoading,
                        onPressed: _isBusy ? null : _loginWithEmail,
                      ),

                      const SizedBox(height: 32),

                      const Row(
                        children: [
                          Expanded(
                            child: Divider(
                              color: AppColors.elevated,
                              thickness: 1,
                            ),
                          ),
                          Padding(
                            padding: EdgeInsets.symmetric(horizontal: 16),
                            child: Text(
                              'Hoặc tiếp tục với',
                              style: TextStyle(
                                color: AppColors.textSecondary,
                                fontSize: 13,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ),
                          Expanded(
                            child: Divider(
                              color: AppColors.elevated,
                              thickness: 1,
                            ),
                          ),
                        ],
                      ),

                      const SizedBox(height: 24),

                      // Social Buttons (spec: 84 x 56, radius 16, bg surface, border 1 elevated)
                      Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          _SocialButton(
                            semanticLabel: 'Đăng nhập bằng Google',
                            onTap: _isBusy ? null : _loginWithGoogle,
                            child: Image.asset(
                              'assets/images/google_logo.png',
                              width: 24,
                              height: 24,
                              errorBuilder: (_, _, _) => const Text(
                                'G',
                                style: TextStyle(
                                  color: AppColors.text,
                                  fontSize: 20,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ),
                          if (_isBiometricSupported) ...[
                            const SizedBox(width: 16),
                            _SocialButton(
                              semanticLabel: 'Đăng nhập bằng sinh trắc học',
                              onTap: _isBusy ? null : _authenticateBiometrics,
                              child: const Icon(
                                Icons.fingerprint_rounded,
                                color: AppColors.text,
                                size: 26,
                              ),
                            ),
                          ],
                        ],
                      ),

                      const SizedBox(height: 24),

                      Center(
                        child: TextButton(
                          onPressed: _isBusy
                              ? null
                              : () => Navigator.pushNamed(
                                  context,
                                  AppRoutes.register,
                                ),
                          style: TextButton.styleFrom(
                            minimumSize: const Size(48, 48),
                          ),
                          child: const Text.rich(
                            TextSpan(
                              style: TextStyle(
                                fontSize: 14,
                                color: AppColors.textSecondary,
                              ),
                              children: [
                                TextSpan(text: 'Chưa có tài khoản? '),
                                TextSpan(
                                  text: 'Đăng ký',
                                  style: TextStyle(
                                    color: AppColors.primaryOnDark,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),

                      Center(
                        child: TextButton(
                          onPressed: _isBusy ? null : _skipLogin,
                          style: TextButton.styleFrom(
                            foregroundColor: AppColors.textSecondary,
                            minimumSize: const Size(48, 48),
                          ),
                          child: const Text(
                            'Tiếp tục không cần đăng nhập',
                            style: TextStyle(
                              fontSize: 14,
                              fontWeight: FontWeight.w500,
                            ),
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
      ),
    );
  }
}

class _SocialButton extends StatelessWidget {
  final String semanticLabel;
  final VoidCallback? onTap;
  final Widget child;

  const _SocialButton({
    required this.semanticLabel,
    required this.onTap,
    required this.child,
  });

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      label: semanticLabel,
      child: Material(
        color: AppColors.surface,
        borderRadius: BorderRadius.circular(16),
        child: InkWell(
          onTap: onTap,
          borderRadius: BorderRadius.circular(16),
          child: Container(
            width: 84,
            height: 56,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: AppColors.elevated, width: 1),
            ),
            alignment: Alignment.center,
            child: child,
          ),
        ),
      ),
    );
  }
}
