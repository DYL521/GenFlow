import XCTest
final class RotationTests: XCTestCase {
    func testSafariRotation() {
        let device = XCUIDevice.shared
        device.orientation = .portrait
        let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
        safari.activate()
        let plot = safari.images["Plot"].firstMatch
        guard plot.waitForExistence(timeout: 8) else { XCTFail("Missing plot"); return }
        plot.pinch(withScale: 2.5, velocity: 1.5)
        sleep(1)
        let origin = safari.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.27))
        origin.press(forDuration: 0.03, thenDragTo: origin.withOffset(CGVector(dx: -108, dy: -52)), withVelocity: .slow, thenHoldForDuration: 0.5)
        sleep(3)
        for orientation in [UIDeviceOrientation.landscapeLeft, .portrait, .landscapeRight, .portrait] {
            device.orientation = orientation
            sleep(2)
            XCTAssertEqual(device.orientation, orientation)
        }
    }
}
