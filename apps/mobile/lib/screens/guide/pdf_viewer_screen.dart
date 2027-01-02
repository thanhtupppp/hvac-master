import 'package:easy_localization/easy_localization.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_cached_pdfview/flutter_cached_pdfview.dart';

import '../../core/theme/app_colors.dart';
import '../../core/widgets/watermark_overlay.dart';
import 'web_pdf_view.dart';

class PdfViewerScreen extends StatelessWidget {
  final String pdfUrl;
  final String title;

  const PdfViewerScreen({super.key, required this.pdfUrl, required this.title});

  @override
  Widget build(BuildContext context) {
    final user = FirebaseAuth.instance.currentUser;
    final watermark = (user != null && !user.isAnonymous)
        ? '1Fix • ${user.email ?? user.uid}'
        : '';

    return Scaffold(
      backgroundColor: AppColors.bg,
      appBar: AppBar(title: Text(title)),
      body: kIsWeb
          ? WebPdfView(pdfUrl: pdfUrl, watermarkText: watermark)
          : WatermarkOverlay(
              enabled: watermark.isNotEmpty,
              text: watermark,
              child: PDF(
                swipeHorizontal: false,
                enableSwipe: true,
                autoSpacing: true,
                pageFling: true,
                fitEachPage: true,
              ).fromUrl(
                pdfUrl,
                placeholder: (double progress) => Center(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      const CircularProgressIndicator(),
                      const SizedBox(height: 16),
                      Text(
                        'guideDetail.pdfLoading'.tr(
                          namedArgs: {'progress': progress.toInt().toString()},
                        ),
                        style: const TextStyle(
                          color: AppColors.textSecondary,
                          fontSize: 14,
                        ),
                      ),
                    ],
                  ),
                ),
                errorWidget: (dynamic error) => Center(
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 24),
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        const Icon(
                          Icons.error_outline_rounded,
                          color: AppColors.error,
                          size: 48,
                        ),
                        const SizedBox(height: 16),
                        Text(
                          'guideDetail.pdfError'.tr(
                            namedArgs: {'err': error.toString()},
                          ),
                          textAlign: TextAlign.center,
                          style: const TextStyle(
                            color: AppColors.textSecondary,
                            fontSize: 14,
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
