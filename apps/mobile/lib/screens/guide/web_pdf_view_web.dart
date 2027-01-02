import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';
// ignore: depend_on_referenced_packages
import 'package:web/web.dart' as web;

/// Renders PDF inline inside the 1Fix Web PWA using `/pdf-viewer.html` (PDF.js)
/// so users stay on `1fix.io.vn` on both iPhone Safari and Desktop browsers.
class WebPdfView extends StatefulWidget {
  final String pdfUrl;
  final String watermarkText;

  const WebPdfView({
    super.key,
    required this.pdfUrl,
    this.watermarkText = '',
  });

  @override
  State<WebPdfView> createState() => _WebPdfViewState();
}

class _WebPdfViewState extends State<WebPdfView> {
  late final String _viewType;

  @override
  void initState() {
    super.initState();
    _viewType =
        '1fix-pdf-viewer-${widget.pdfUrl.hashCode}-${DateTime.now().microsecondsSinceEpoch}';

    final viewerUri = Uri(
      path: '/pdf-viewer.html',
      queryParameters: {
        'url': widget.pdfUrl,
        if (widget.watermarkText.trim().isNotEmpty) 'wm': widget.watermarkText,
      },
    ).toString();

    ui_web.platformViewRegistry.registerViewFactory(_viewType, (int viewId) {
      final iframe = web.HTMLIFrameElement()
        ..src = viewerUri
        ..style.border = 'none'
        ..style.width = '100%'
        ..style.height = '100%';
      return iframe;
    });
  }

  @override
  Widget build(BuildContext context) {
    return HtmlElementView(viewType: _viewType);
  }
}
