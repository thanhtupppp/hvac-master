import 'dart:math' as math;
import 'package:flutter/material.dart';

/// Subtle diagonal tiled watermark overlay (displays viewer email/UID)
/// to deter unauthorized screenshot redistribution of VIP technical guides.
class WatermarkOverlay extends StatelessWidget {
  final String text;
  final Widget child;
  final bool enabled;

  const WatermarkOverlay({
    super.key,
    required this.text,
    required this.child,
    this.enabled = true,
  });

  @override
  Widget build(BuildContext context) {
    if (!enabled || text.trim().isEmpty) return child;
    return Stack(
      children: [
        child,
        Positioned.fill(
          child: IgnorePointer(
            child: CustomPaint(
              painter: _DiagonalWatermarkPainter(text: text.trim()),
            ),
          ),
        ),
      ],
    );
  }
}

class _DiagonalWatermarkPainter extends CustomPainter {
  final String text;

  const _DiagonalWatermarkPainter({required this.text});

  @override
  void paint(Canvas canvas, Size size) {
    final textStyle = TextStyle(
      color: Colors.white.withValues(alpha: 0.055),
      fontSize: 13,
      fontWeight: FontWeight.w600,
      letterSpacing: 0.8,
    );
    final tp = TextPainter(
      text: TextSpan(text: text, style: textStyle),
      textDirection: TextDirection.ltr,
      maxLines: 1,
    )..layout();

    canvas.save();
    canvas.clipRect(Offset.zero & size);

    const angle = -math.pi / 6; // -30 degrees
    const stepX = 220.0;
    const stepY = 140.0;

    final diag = math.sqrt(size.width * size.width + size.height * size.height);
    canvas.translate(size.width / 2, size.height / 2);
    canvas.rotate(angle);

    for (double y = -diag; y <= diag; y += stepY) {
      for (double x = -diag; x <= diag; x += stepX) {
        tp.paint(canvas, Offset(x, y));
      }
    }

    canvas.restore();
  }

  @override
  bool shouldRepaint(covariant _DiagonalWatermarkPainter oldDelegate) =>
      oldDelegate.text != text;
}
