import UIKit
import Capacitor
import LocalAuthentication
import Security
import Network
import CoreTelephony
import CoreLocation

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

}

@objc(RadiantBridgeViewController)
class RadiantBridgeViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        super.capacitorDidLoad()
        bridge?.registerPluginInstance(RadiantBiometricsPlugin())
        bridge?.registerPluginInstance(RadiantNativeAuthStorePlugin())
        bridge?.registerPluginInstance(RadiantDeviceTelemetryPlugin())
        bridge?.registerPluginInstance(RadiantDutyTrackingPlugin())
    }
}

@objc(RadiantDeviceTelemetryPlugin)
public class RadiantDeviceTelemetryPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RadiantDeviceTelemetryPlugin"
    public let jsName = "RadiantDeviceTelemetry"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getStatus", returnType: CAPPluginReturnPromise)
    ]

    @objc func getStatus(_ call: CAPPluginCall) {
        UIDevice.current.isBatteryMonitoringEnabled = true
        let rawBattery = UIDevice.current.batteryLevel
        let batteryLevel: NSNumber? = rawBattery >= 0 ? NSNumber(value: Int(round(rawBattery * 100))) : nil
        let batteryState = UIDevice.current.batteryState
        let isCharging = batteryState == .charging || batteryState == .full

        let monitor = NWPathMonitor()
        let queue = DispatchQueue(label: "app.com.radiantguard.telemetry")
        var didResolve = false

        func cellularGeneration() -> String? {
            let info = CTTelephonyNetworkInfo()
            var technologies: [String] = []
            if #available(iOS 12.0, *) {
                if let currentByService = info.serviceCurrentRadioAccessTechnology {
                    technologies = Array(currentByService.values)
                } else if let current = info.currentRadioAccessTechnology {
                    technologies = [current]
                }
            } else if let current = info.currentRadioAccessTechnology {
                technologies = [current]
            }

            for tech in technologies {
                if #available(iOS 14.1, *) {
                    if tech == CTRadioAccessTechnologyNR || tech == CTRadioAccessTechnologyNRNSA {
                        return "5G"
                    }
                }
                if tech == CTRadioAccessTechnologyLTE {
                    return "4G"
                }
                if [CTRadioAccessTechnologyWCDMA, CTRadioAccessTechnologyHSDPA, CTRadioAccessTechnologyHSUPA, CTRadioAccessTechnologyCDMAEVDORev0, CTRadioAccessTechnologyCDMAEVDORevA, CTRadioAccessTechnologyCDMAEVDORevB, CTRadioAccessTechnologyeHRPD].contains(tech) {
                    return "3G"
                }
                if [CTRadioAccessTechnologyGPRS, CTRadioAccessTechnologyEdge, CTRadioAccessTechnologyCDMA1x].contains(tech) {
                    return "2G"
                }
            }
            return technologies.isEmpty ? "Cellular" : "Cellular"
        }

        func resolve(path: NWPath) {
            if didResolve { return }
            didResolve = true
            monitor.cancel()

            var networkType = "Offline"
            if path.status == .satisfied {
                if path.usesInterfaceType(.wifi) {
                    networkType = "WiFi"
                } else if path.usesInterfaceType(.cellular) {
                    networkType = cellularGeneration() ?? "Cellular"
                } else if path.usesInterfaceType(.wiredEthernet) {
                    networkType = "Ethernet"
                } else {
                    networkType = "Online"
                }
            }

            DispatchQueue.main.async {
                var payload: [String: Any] = [
                    "isCharging": isCharging,
                    "connected": path.status == .satisfied,
                    "networkType": networkType,
                    "source": "ios-radiant"
                ]
                if let batteryLevel = batteryLevel {
                    payload["batteryLevel"] = batteryLevel
                }
                call.resolve(payload)
            }
        }

        monitor.pathUpdateHandler = { path in
            resolve(path: path)
        }
        monitor.start(queue: queue)
        queue.asyncAfter(deadline: .now() + 0.8) {
            resolve(path: monitor.currentPath)
        }
    }
}

@objc(RadiantBiometricsPlugin)
public class RadiantBiometricsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RadiantBiometricsPlugin"
    public let jsName = "RadiantBiometrics"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "check", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "authenticate", returnType: CAPPluginReturnPromise)
    ]

    private func biometryLabel(_ type: LABiometryType) -> String {
        if type == .faceID {
            return "Face ID"
        }
        if type == .touchID {
            return "Touch ID"
        }
        if #available(iOS 17.0, *), type == .opticID {
            return "Optic ID"
        }
        return "Device passcode"
    }

    @objc func check(_ call: CAPPluginCall) {
        let context = LAContext()
        context.localizedFallbackTitle = "Use Passcode"
        var error: NSError?
        let available = context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error)
        let biometryAvailable = context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
        call.resolve([
            "available": available,
            "biometryAvailable": biometryAvailable,
            "deviceSecure": available,
            "biometryType": String(context.biometryType.rawValue),
            "label": biometryLabel(context.biometryType),
            "code": error?.domain ?? (available ? "available" : "unavailable"),
            "reason": error?.localizedDescription ?? "Device authentication is available."
        ])
    }

    @objc func authenticate(_ call: CAPPluginCall) {
        let reason = call.getString("reason") ?? "Unlock Radiant Guard"
        let context = LAContext()
        context.localizedCancelTitle = "Cancel"
        context.localizedFallbackTitle = "Use Passcode"

        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            call.reject(error?.localizedDescription ?? "Face ID or device passcode is not available", "notAvailable")
            return
        }

        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { success, authError in
            DispatchQueue.main.async {
                if success {
                    call.resolve(["success": true])
                } else {
                    call.reject(authError?.localizedDescription ?? "Authentication failed", "authFailed")
                }
            }
        }
    }
}

@objc(RadiantNativeAuthStorePlugin)
public class RadiantNativeAuthStorePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RadiantNativeAuthStorePlugin"
    public let jsName = "RadiantNativeAuthStore"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getPhone", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setPhone", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearPhone", returnType: CAPPluginReturnPromise)
    ]

    private let service = "app.com.radiantguard.biometric"
    private let account = "primary-phone"

    private func baseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account
        ]
    }

    @objc func getPhone(_ call: CAPPluginCall) {
        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data, let phone = String(data: data, encoding: .utf8), !phone.isEmpty else {
            call.resolve(["hasPhone": false])
            return
        }

        call.resolve(["hasPhone": true, "phone": phone])
    }

    @objc func setPhone(_ call: CAPPluginCall) {
        guard let phone = call.getString("phone"), !phone.isEmpty else {
            call.reject("Missing phone", "missingPhone")
            return
        }

        guard let data = phone.data(using: .utf8) else {
            call.reject("Phone could not be encoded", "encodeFailed")
            return
        }

        SecItemDelete(baseQuery() as CFDictionary)
        var attributes = baseQuery()
        attributes[kSecValueData as String] = data
        attributes[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        let status = SecItemAdd(attributes as CFDictionary, nil)
        if status == errSecSuccess {
            call.resolve(["saved": true])
        } else {
            call.reject("Keychain save failed", "keychainSaveFailed", NSError(domain: NSOSStatusErrorDomain, code: Int(status)))
        }
    }

    @objc func clearPhone(_ call: CAPPluginCall) {
        SecItemDelete(baseQuery() as CFDictionary)
        call.resolve(["cleared": true])
    }
}

/// Live location from Start duty to End duty, also with the phone locked or another app open.
/// Started only while the app is open (iOS shows the blue location mark the whole time), keeps points on
/// the phone while there is no network, and stops itself when the duty ends (the server answers "stop").
@objc(RadiantDutyTrackingPlugin)
public class RadiantDutyTrackingPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "RadiantDutyTrackingPlugin"
    public let jsName = "RadiantDutyTracking"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "status", returnType: CAPPluginReturnPromise)
    ]

    private let store = UserDefaults.standard
    private let prefix = "radiant.duty."
    private var manager: CLLocationManager?
    private var waiting: CAPPluginCall?
    private var running = false
    private var sending = false
    private var lastKept: CLLocation?
    private var latest: CLLocation?
    private var lastSendAt = Date.distantPast
    private let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private func text(_ name: String) -> String { store.string(forKey: prefix + name) ?? "" }
    private func number(_ name: String, _ fallback: Double) -> Double { store.object(forKey: prefix + name) == nil ? fallback : store.double(forKey: prefix + name) }
    private var points: [[String: Any]] {
        get { store.array(forKey: prefix + "points") as? [[String: Any]] ?? [] }
        set { store.set(Array(newValue.suffix(5000)), forKey: prefix + "points") }
    }
    private func state() -> [String: Any] { ["running": running, "duty": text("duty"), "batteryFree": true] }

    @objc func start(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), let url = call.getString("url"), let duty = call.getString("duty"),
              // Only our own server ever receives a location.
              let own = bridge?.config.serverURL.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")), url.hasPrefix(own + "/") else {
            call.reject("Not valid")
            return
        }
        DispatchQueue.main.async {
            if duty != self.text("duty") { self.points = [] }
            self.store.set(key, forKey: self.prefix + "key")
            self.store.set(url, forKey: self.prefix + "url")
            self.store.set(duty, forKey: self.prefix + "duty")
            self.store.set(call.getDouble("until") ?? 0, forKey: self.prefix + "until")
            self.store.set(call.getDouble("send") ?? 45, forKey: self.prefix + "send")
            self.store.set(call.getDouble("move") ?? 50, forKey: self.prefix + "move")
            let m = self.manager ?? CLLocationManager()
            m.delegate = self
            self.manager = m
            switch m.authorizationStatus {
            case .notDetermined:
                self.waiting = call
                m.requestWhenInUseAuthorization()
            case .denied, .restricted:
                call.reject("Location is not allowed", "denied")
            default:
                self.begin()
                call.resolve(self.state())
            }
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.finish()
            call.resolve(self.state())
        }
    }

    @objc func status(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.state()) }
    }

    private func begin() {
        guard let m = manager else { return }
        m.desiredAccuracy = kCLLocationAccuracyNearestTenMeters
        m.distanceFilter = 10
        m.activityType = .other
        m.pausesLocationUpdatesAutomatically = false
        m.allowsBackgroundLocationUpdates = true
        m.showsBackgroundLocationIndicator = true
        m.startUpdatingLocation()
        running = true
        lastSendAt = .distantPast
    }

    private func finish() {
        manager?.stopUpdatingLocation()
        manager?.allowsBackgroundLocationUpdates = false
        running = false
        for name in ["key", "url", "duty", "until", "points"] { store.removeObject(forKey: prefix + name) }
        lastKept = nil
        latest = nil
    }

    public func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        guard let call = waiting, m.authorizationStatus != .notDetermined else { return }
        waiting = nil
        if m.authorizationStatus == .denied || m.authorizationStatus == .restricted {
            call.reject("Location is not allowed", "denied")
        } else {
            begin()
            call.resolve(state())
        }
    }

    public func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {}

    public func locationManager(_ m: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard running else { return }
        for l in locations where l.horizontalAccuracy >= 0 && l.horizontalAccuracy <= 100 && abs(l.timestamp.timeIntervalSinceNow) < 120 {
            latest = l
            if lastKept == nil || l.distance(from: lastKept!) >= max(number("move", 50), l.horizontalAccuracy) {
                lastKept = l
                points.append(json(l))
            }
        }
        if Date().timeIntervalSince1970 > number("until", 0) {
            finish()
        } else if Date().timeIntervalSince(lastSendAt) >= number("send", 45) {
            send()
        }
    }

    private func json(_ l: CLLocation) -> [String: Any] {
        ["lat": l.coordinate.latitude, "lng": l.coordinate.longitude, "accuracy": (l.horizontalAccuracy * 10).rounded() / 10, "at": iso.string(from: l.timestamp)]
    }

    private func send() {
        guard !sending, let url = URL(string: text("url")) else { return }
        sending = true
        lastSendAt = Date()
        let batch = Array(points.prefix(300))
        UIDevice.current.isBatteryMonitoringEnabled = true
        var body: [String: Any] = ["key": text("key"), "points": batch]
        if let l = latest { body["last"] = json(l) }
        if UIDevice.current.batteryLevel >= 0 { body["battery"] = Int((UIDevice.current.batteryLevel * 100).rounded()) }
        body["charging"] = UIDevice.current.batteryState == .charging || UIDevice.current.batteryState == .full
        var request = URLRequest(url: url, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        let duty = text("duty")
        URLSession.shared.dataTask(with: request) { data, response, _ in
            DispatchQueue.main.async {
                self.sending = false
                guard self.running, duty == self.text("duty"), (response as? HTTPURLResponse)?.statusCode == 200, let data = data,
                      let reply = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
                self.points = Array(self.points.dropFirst(batch.count))
                if reply["stop"] as? Bool == true { self.finish(); return }
                if let v = reply["send"] as? Double { self.store.set(v, forKey: self.prefix + "send") }
                if let v = reply["move"] as? Double { self.store.set(v, forKey: self.prefix + "move") }
                if !self.points.isEmpty { self.send() }
            }
        }.resume()
    }
}
