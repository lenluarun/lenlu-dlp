import 'package:flutter_test/flutter_test.dart';

import 'package:lenlu_dlp/theme/lenlu_theme.dart';

void main() {
  test('material theme applies DM Sans to Flutter text styles', () {
    final theme = LenluThemePalette.of(LenluThemeId.dark).toMaterialTheme();

    expect(theme.textTheme.displayLarge?.fontFamily, 'DM Sans');
    expect(theme.textTheme.bodyMedium?.fontFamily, 'DM Sans');
    expect(theme.textTheme.labelSmall?.fontFamily, 'DM Sans');
  });
}
