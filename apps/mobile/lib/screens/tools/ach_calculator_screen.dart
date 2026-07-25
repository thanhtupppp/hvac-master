import 'package:flutter/material.dart';
import 'package:easy_localization/easy_localization.dart';
import '../../core/hvac/models/enums.dart';
import '../../core/theme/app_colors.dart';

class AchCalculatorScreen extends StatefulWidget {
  const AchCalculatorScreen({super.key});

  @override
  State<AchCalculatorScreen> createState() => _AchCalculatorScreenState();
}

class _AchCalculatorScreenState extends State<AchCalculatorScreen> {
  final _lengthController = TextEditingController(text: '');
  final _widthController = TextEditingController(text: '');
  final _heightController = TextEditingController(text: '');
  final _achController = TextEditingController(text: '6');
  final _flowController = TextEditingController();

  bool _calcFromAch = true;
  UnitSystem _unit = UnitSystem.metric;

  @override
  void initState() {
    super.initState();
    _recalculate();
  }

  @override
  void dispose() {
    _lengthController.dispose();
    _widthController.dispose();
    _heightController.dispose();
    _achController.dispose();
    _flowController.dispose();
    super.dispose();
  }

  void _recalculate() {
    final l = double.tryParse(_lengthController.text);
    final w = double.tryParse(_widthController.text);
    final h = double.tryParse(_heightController.text);
    if (l == null || w == null || h == null) return;

    if (_calcFromAch) {
      final ach = double.tryParse(_achController.text);
      if (ach == null || ach <= 0) return;

      final volCuFt = _volCuFt(l, w, h);
      if (volCuFt <= 0) return;

      final cfm = (ach * volCuFt) / 60;
      _flowController.text = cfm.toStringAsFixed(1);
    } else {
      final flow = double.tryParse(_flowController.text);
      if (flow == null || flow <= 0) return;

      final volCuFt = _volCuFt(l, w, h);
      if (volCuFt <= 0) return;

      final cfm = _unit == UnitSystem.metric ? flow / 1.699 : flow;
      final ach = (cfm * 60) / volCuFt;

      // Guard: only write if value actually changed to avoid cursor jump
      if (_achController.text != ach.toStringAsFixed(1)) {
        _achController.text = ach.toStringAsFixed(1);
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: AppColors.bgPrimary,
      appBar: AppBar(
        backgroundColor: Colors.transparent,
        elevation: 0,
        leading: IconButton(
          icon: const Icon(
            Icons.arrow_back_ios_new,
            color: Colors.white,
            size: 20,
          ),
          onPressed: () => Navigator.of(context).pop(),
        ),
        title: const Text(
          'ach.title',
          style: TextStyle(
            color: Colors.white,
            fontSize: 18,
            fontWeight: FontWeight.bold,
          ),
        ).tr(),
        centerTitle: true,
      ),
      body: ListView(
        padding: const EdgeInsets.all(24),
        children: [
          _buildModeToggle(),
          const SizedBox(height: 16),
          _buildInputCard(),
          const SizedBox(height: 16),
          _buildUnitToggle(),
          const SizedBox(height: 24),
          _buildResultCard(),
          const SizedBox(height: 24),
          _buildAchGuide(),
        ],
      ),
    );
  }

  Widget _buildModeToggle() {
    return Container(
      padding: const EdgeInsets.all(4),
      decoration: BoxDecoration(
        color: AppColors.bgSecondary,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Row(
        children: [
          Expanded(
            child: GestureDetector(
              onTap: () => setState(() {
                _calcFromAch = true;
                _recalculate();
              }),
              child: Container(
                padding: const EdgeInsets.symmetric(vertical: 10),
                decoration: BoxDecoration(
                  color: _calcFromAch ? AppColors.bgCard : Colors.transparent,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  'ach.modeFromAch'.tr(),
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 12,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            ),
          ),
          Expanded(
            child: GestureDetector(
              onTap: () => setState(() {
                _calcFromAch = false;
                _recalculate();
              }),
              child: Container(
                padding: const EdgeInsets.symmetric(vertical: 10),
                decoration: BoxDecoration(
                  color: !_calcFromAch ? AppColors.bgCard : Colors.transparent,
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  'ach.modeFromCfm'.tr(),
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 12,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildInputCard() {
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: AppColors.bgCard,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: AppColors.divider),
      ),
      child: Column(
        children: [
          _buildField(
            'airflow.fieldRoomLength'.tr(),
            _lengthController,
            _dimUnit,
            onChanged: _recalculate,
          ),
          const SizedBox(height: 12),
          _buildField(
            'airflow.fieldRoomWidth'.tr(),
            _widthController,
            _dimUnit,
            onChanged: _recalculate,
          ),
          const SizedBox(height: 12),
          _buildField(
            'airflow.fieldRoomHeight'.tr(),
            _heightController,
            _dimUnit,
            onChanged: _recalculate,
          ),
          const SizedBox(height: 12),
          const Divider(color: AppColors.divider),
          const SizedBox(height: 12),
          if (_calcFromAch)
            _buildField(
              'ach.fieldAchTarget'.tr(),
              _achController,
              'lần/giờ',
              onChanged: _recalculate,
            )
          else
            _buildField(
              'airflow.fieldFlow'.tr(),
              _flowController,
              _flowUnit,
              onChanged: _recalculate,
            ),
        ],
      ),
    );
  }

  String get _dimUnit => _unit == UnitSystem.metric ? 'm' : 'ft';
  String get _flowUnit => _unit == UnitSystem.metric ? 'm³/h' : 'CFM';
  String get _volUnit => _unit == UnitSystem.metric ? 'm³' : 'ft³';

  /// Volume in ft³ — dimensions are entered in the selected unit system,
  /// so only convert when the user is using metric.
  double _volCuFt(double l, double w, double h) =>
      _unit == UnitSystem.imperial ? l * w * h : l * w * h * 35.3147;

  double _volCuM(double l, double w, double h) => _volCuFt(l, w, h) / 35.3147;

  Widget _buildField(
    String label,
    TextEditingController ctrl,
    String unit, {
    VoidCallback? onChanged,
  }) {
    return Row(
      children: [
        Expanded(
          child: Text(
            label,
            style: const TextStyle(
              color: AppColors.textSecondary,
              fontSize: 13,
            ),
          ),
        ),
        SizedBox(
          width: 120,
          child: TextField(
            controller: ctrl,
            onChanged: onChanged != null ? (_) => onChanged() : null,
            style: const TextStyle(
              color: Colors.white,
              fontSize: 16,
              fontWeight: FontWeight.bold,
            ),
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            textAlign: TextAlign.right,
            decoration: InputDecoration(
              border: InputBorder.none,
              isDense: true,
              contentPadding: EdgeInsets.zero,
              suffixText: unit,
              suffixStyle: const TextStyle(
                color: AppColors.textMuted,
                fontSize: 12,
              ),
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildUnitToggle() {
    return Row(
      children: [
        Text(
          'calc.unitSystem'.tr(),
          style: const TextStyle(color: AppColors.textMuted, fontSize: 13),
        ),
        const SizedBox(width: 12),
        SegmentedButton<UnitSystem>(
          segments: [
            ButtonSegment(value: UnitSystem.metric, label: Text('calc.metric'.tr())),
            ButtonSegment(value: UnitSystem.imperial, label: Text('calc.imperial'.tr())),
          ],
          selected: {_unit},
          onSelectionChanged: (s) => setState(() {
            _unit = s.first;
            _recalculate();
          }),
        ),
      ],
    );
  }

  Widget _buildResultCard() {
    final l = double.tryParse(_lengthController.text) ?? 0;
    final w = double.tryParse(_widthController.text) ?? 0;
    final h = double.tryParse(_heightController.text) ?? 0;
    final volCuFt = _volCuFt(l, w, h);
    final volCuM = _volCuM(l, w, h);
    final ach = double.tryParse(_achController.text) ?? 0;

    final cfm = (ach * volCuFt) / 60;
    final flowCMH = cfm * 1.699;

    final displayVol = _unit == UnitSystem.metric ? volCuM : volCuFt;
    final displayFlow = _unit == UnitSystem.metric ? flowCMH : cfm;
    final volUnit = _volUnit;
    final flowUnit = _flowUnit;

    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: AppColors.bgCard,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: AppColors.divider),
      ),
      child: Column(
        children: [
          _buildResultRow(
            'ach.resultRoomVolume'.tr(),
            '${displayVol.toStringAsFixed(1)} $volUnit',
          ),
          const SizedBox(height: 8),
          _buildResultRow('ach.resultAch'.tr(), '${ach.toStringAsFixed(1)} lần/giờ'),
          const SizedBox(height: 8),
          _buildResultRow(
            'ach.resultFlowRequired'.tr(),
            '${displayFlow.toStringAsFixed(1)} $flowUnit',
          ),
        ],
      ),
    );
  }

  Widget _buildResultRow(String label, String value) {
    return Row(
      mainAxisAlignment: MainAxisAlignment.spaceBetween,
      children: [
        Text(
          label,
          style: const TextStyle(color: AppColors.textSecondary, fontSize: 13),
        ),
        Text(
          value,
          style: const TextStyle(
            color: Colors.white,
            fontSize: 18,
            fontWeight: FontWeight.bold,
          ),
        ),
      ],
    );
  }

  Widget _buildAchGuide() {
    final guides = [
      ('ach.guideBedroom'.tr(), '4–6 ACH'),
      ('ach.guideLiving'.tr(), '4–8 ACH'),
      ('ach.guideKitchen'.tr(), '15–25 ACH'),
      ('ach.guideBathroom'.tr(), '8–12 ACH'),
      ('ach.guideServer'.tr(), '15–30 ACH'),
    ];
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: AppColors.bgCard,
        borderRadius: BorderRadius.circular(24),
        border: Border.all(color: AppColors.divider),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            'ach.guideTitle'.tr(),
            style: const TextStyle(
              color: AppColors.textMuted,
              fontSize: 11,
              fontWeight: FontWeight.bold,
              letterSpacing: 1,
            ),
          ),
          const SizedBox(height: 12),
          for (final g in guides) ...[
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  g.$1,
                  style: const TextStyle(
                    color: AppColors.textSecondary,
                    fontSize: 13,
                  ),
                ),
                Text(
                  g.$2,
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 13,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
          ],
        ],
      ),
    );
  }
}
