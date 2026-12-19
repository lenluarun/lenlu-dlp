import XCTest
import WebKit
@testable import LenluDLP

final class LaunchTests: XCTestCase {
    @MainActor
    func testAgreementAndDeviceInsets() async throws {
        let delegate = try XCTUnwrap(UIApplication.shared.delegate as? AppDelegate)
        let window = try XCTUnwrap(delegate.window)
        let view = try XCTUnwrap(window.rootViewController?.view)
        let browser = try XCTUnwrap(view.subviews.compactMap { $0 as? WKWebView }.first)
        let ready = """
          document.querySelector('#terms')?.textContent.length > 100 &&
          !document.querySelector('#agreement').hidden &&
          document.querySelector('#accept').disabled && !document.querySelector('#terminal')
          """
        var loaded = false
        for _ in 0..<100 {
            if let result = try? await browser.evaluateJavaScript(ready), result as? Bool == true {
                loaded = true
                break
            }
            try await Task.sleep(nanoseconds: 200_000_000)
        }
        XCTAssertTrue(loaded, "The installed app must load the local agreement before activation")
        XCTAssertEqual(browser.url?.lastPathComponent, "index.html")
        XCTAssertEqual(browser.scrollView.contentInsetAdjustmentBehavior, .never)
        let scene = try XCTUnwrap(window.windowScene)
        for orientation: UIInterfaceOrientationMask in [.portrait, .landscape, .portrait] {
            let portrait = orientation == .portrait
            scene.requestGeometryUpdate(.iOS(interfaceOrientations: orientation)) { error in
                XCTFail("Rotation failed: \(error.localizedDescription)")
            }
            for _ in 0..<60 {
                if scene.interfaceOrientation.isPortrait == portrait && view.window != nil &&
                    (view.bounds.height > view.bounds.width) == portrait { break }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            try await Task.sleep(nanoseconds: 500_000_000)
            view.layoutIfNeeded()
            XCTAssertEqual(scene.interfaceOrientation.isPortrait, portrait)
            let safe = view.safeAreaLayoutGuide.layoutFrame
            XCTAssertEqual(browser.frame.minY, safe.minY + HeaderSpacing.gap(above: view.safeAreaInsets.top), accuracy: 1)
            XCTAssertEqual(browser.frame.minX, safe.minX, accuracy: 1)
            XCTAssertEqual(browser.frame.maxX, safe.maxX, accuracy: 1)
            XCTAssertEqual(browser.frame.maxY, view.keyboardLayoutGuide.layoutFrame.minY, accuracy: 1)
            let stillLocked = try await browser.evaluateJavaScript(ready)
            XCTAssertEqual(stillLocked as? Bool, true)
        }
    }

}
