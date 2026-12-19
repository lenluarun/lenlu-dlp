import Foundation

enum HeaderSpacing {
    // The native safe area already includes the status bar and any cutout.
    static func gap(above safeTop: CGFloat) -> CGFloat {
        min(16, max(0, safeTop) / 3)
    }
}
