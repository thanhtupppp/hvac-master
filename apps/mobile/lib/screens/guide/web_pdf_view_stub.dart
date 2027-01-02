import 'package:flutter/material.dart';

class WebPdfView extends StatelessWidget {
  final String pdfUrl;
  final String watermarkText;

  const WebPdfView({
    super.key,
    required this.pdfUrl,
    this.watermarkText = '',
  });

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
