import 'package:flutter/material.dart';
import 'package:google_fonts/google_fonts.dart';

enum LenluThemeId {
  dark('dark', 'LENLU OBSIDIAN'),
  green('green', 'MINT GREEN'),
  powershell('powershell', 'POWERSHELL BLUE'),
  ubuntu('ubuntu', 'UBUNTU PURPLE'),
  matrix('matrix', 'MATRIX NEON'),
  amber('amber', 'AMBER RETRO');

  const LenluThemeId(this.key, this.label);
  final String key;
  final String label;

  static LenluThemeId fromKey(String? key) {
    return LenluThemeId.values.firstWhere(
      (t) => t.key == key,
      orElse: () => LenluThemeId.dark,
    );
  }
}

class LenluThemePalette {
  const LenluThemePalette({
    required this.id,
    required this.accent,
    required this.accentHi,
    required this.accentInk,
    required this.glass,
    required this.glassStrong,
    required this.scene2,
    required this.scene3,
    required this.sceneBaseTop,
    required this.sceneBaseMid,
    required this.sceneBaseBot,
  });

  final LenluThemeId id;
  final Color accent;
  final Color accentHi;
  final Color accentInk;
  final Color glass;
  final Color glassStrong;
  final Color scene2;
  final Color scene3;
  final Color sceneBaseTop;
  final Color sceneBaseMid;
  final Color sceneBaseBot;

  static const Color card = Color.fromRGBO(255, 255, 255, 0.06);
  static const Color cardHover = Color.fromRGBO(255, 255, 255, 0.11);
  static const Color line = Color.fromRGBO(255, 255, 255, 0.14);
  static const Color lineSoft = Color.fromRGBO(255, 255, 255, 0.08);
  static const Color text = Color(0xFFF8FAFC);
  static const Color text2 = Color.fromRGBO(248, 250, 252, 0.78);
  static const Color text3 = Color.fromRGBO(248, 250, 252, 0.54);
  static const Color bgPrimary = Color.fromRGBO(8, 9, 15, 0.45);
  static const Color bgSecondary = Color.fromRGBO(255, 255, 255, 0.05);
  static const Color bgTertiary = Color.fromRGBO(255, 255, 255, 0.09);
  static const Color alertColor = Color(0xFFFF6B7A);
  static const Color successColor = Color(0xFF4ADE80);
  static const Color warningColor = Color(0xFFFBBF24);

  Color get accentSoft => accentHi.withValues(alpha: 0.20);
  Color get accentGlow => accentHi.withValues(alpha: 0.30);

  static LenluThemePalette of(LenluThemeId id) {
    switch (id) {
      case LenluThemeId.dark:
        return const LenluThemePalette(
          id: LenluThemeId.dark,
          accent: Color(0xFF6A48F5),
          accentHi: Color(0xFFA78BFA),
          accentInk: Colors.white,
          glass: Color.fromRGBO(14, 15, 24, 0.72),
          glassStrong: Color.fromRGBO(10, 11, 18, 0.88),
          scene2: Color.fromRGBO(124, 92, 255, 0.34),
          scene3: Color.fromRGBO(167, 139, 250, 0.22),
          sceneBaseTop: Color(0xFF0B0C12),
          sceneBaseMid: Color(0xFF121420),
          sceneBaseBot: Color(0xFF090A10),
        );
      case LenluThemeId.green:
        return const LenluThemePalette(
          id: LenluThemeId.green,
          accent: Color(0xFF18A964),
          accentHi: Color(0xFF7DFFB0),
          accentInk: Colors.white,
          glass: Color.fromRGBO(14, 15, 24, 0.72),
          glassStrong: Color.fromRGBO(10, 11, 18, 0.88),
          scene2: Color.fromRGBO(60, 170, 100, 0.60),
          scene3: Color.fromRGBO(40, 120, 85, 0.50),
          sceneBaseTop: Color(0xFF0D1A14),
          sceneBaseMid: Color(0xFF13271D),
          sceneBaseBot: Color(0xFF09120E),
        );
      case LenluThemeId.powershell:
        return const LenluThemePalette(
          id: LenluThemeId.powershell,
          accent: Color(0xFF2C6BE0),
          accentHi: Color(0xFF9DC2FF),
          accentInk: Colors.white,
          glass: Color.fromRGBO(14, 15, 24, 0.72),
          glassStrong: Color.fromRGBO(10, 11, 18, 0.88),
          scene2: Color.fromRGBO(60, 120, 220, 0.55),
          scene3: Color.fromRGBO(45, 80, 170, 0.50),
          sceneBaseTop: Color(0xFF0B1324),
          sceneBaseMid: Color(0xFF142240),
          sceneBaseBot: Color(0xFF090F1C),
        );
      case LenluThemeId.ubuntu:
        return const LenluThemePalette(
          id: LenluThemeId.ubuntu,
          accent: Color(0xFFB84592),
          accentHi: Color(0xFFFF9A5C),
          accentInk: Colors.white,
          glass: Color.fromRGBO(14, 15, 24, 0.72),
          glassStrong: Color.fromRGBO(10, 11, 18, 0.88),
          scene2: Color.fromRGBO(150, 70, 140, 0.55),
          scene3: Color.fromRGBO(180, 80, 60, 0.45),
          sceneBaseTop: Color(0xFF1A0E18),
          sceneBaseMid: Color(0xFF2B1526),
          sceneBaseBot: Color(0xFF120A10),
        );
      case LenluThemeId.matrix:
        return const LenluThemePalette(
          id: LenluThemeId.matrix,
          accent: Color(0xFF189E3C),
          accentHi: Color(0xFF5DFF3C),
          accentInk: Colors.white,
          glass: Color.fromRGBO(14, 15, 24, 0.72),
          glassStrong: Color.fromRGBO(10, 11, 18, 0.88),
          scene2: Color.fromRGBO(40, 160, 40, 0.55),
          scene3: Color.fromRGBO(20, 110, 40, 0.50),
          sceneBaseTop: Color(0xFF061208),
          sceneBaseMid: Color(0xFF0C2110),
          sceneBaseBot: Color(0xFF040A05),
        );
      case LenluThemeId.amber:
        return const LenluThemePalette(
          id: LenluThemeId.amber,
          accent: Color(0xFFC27812),
          accentHi: Color(0xFFFFC94D),
          accentInk: Colors.white,
          glass: Color.fromRGBO(14, 15, 24, 0.72),
          glassStrong: Color.fromRGBO(10, 11, 18, 0.88),
          scene2: Color.fromRGBO(200, 130, 40, 0.50),
          scene3: Color.fromRGBO(170, 100, 30, 0.45),
          sceneBaseTop: Color(0xFF1B1308),
          sceneBaseMid: Color(0xFF2A1E0C),
          sceneBaseBot: Color(0xFF120C05),
        );
    }
  }

  ThemeData toMaterialTheme() {
    final base = ThemeData.dark(useMaterial3: true);
    final TextTheme baseTextTheme = base.textTheme;
    TextStyle? dmSans(TextStyle? style) =>
        style == null ? null : GoogleFonts.dmSans(textStyle: style);
    final textTheme = baseTextTheme.copyWith(
      displayLarge: dmSans(baseTextTheme.displayLarge),
      displayMedium: dmSans(baseTextTheme.displayMedium),
      displaySmall: dmSans(baseTextTheme.displaySmall),
      headlineLarge: dmSans(baseTextTheme.headlineLarge),
      headlineMedium: dmSans(baseTextTheme.headlineMedium),
      headlineSmall: dmSans(baseTextTheme.headlineSmall),
      titleLarge: dmSans(baseTextTheme.titleLarge),
      titleMedium: dmSans(baseTextTheme.titleMedium),
      titleSmall: dmSans(baseTextTheme.titleSmall),
      bodyLarge: dmSans(baseTextTheme.bodyLarge),
      bodyMedium: dmSans(baseTextTheme.bodyMedium),
      bodySmall: dmSans(baseTextTheme.bodySmall),
      labelLarge: dmSans(baseTextTheme.labelLarge),
      labelMedium: dmSans(baseTextTheme.labelMedium),
      labelSmall: dmSans(baseTextTheme.labelSmall),
    );
    return base.copyWith(
      scaffoldBackgroundColor: sceneBaseTop,
      colorScheme: ColorScheme.dark(
        primary: accent,
        secondary: accentHi,
        surface: glassStrong,
        error: alertColor,
        onPrimary: accentInk,
        onSurface: text,
      ),
      textTheme: textTheme.apply(
        bodyColor: text,
        displayColor: text,
      ),
    );
  }
}

TextStyle monoStyle({
  double fontSize = 12,
  FontWeight fontWeight = FontWeight.w500,
  Color color = LenluThemePalette.text,
  double? letterSpacing,
}) {
  return GoogleFonts.jetBrainsMono(
    fontSize: fontSize,
    fontWeight: fontWeight,
    color: color,
    letterSpacing: letterSpacing,
  );
}
