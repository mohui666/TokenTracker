import Foundation

enum Constants {
    static let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
    #if DEBUG
    static let serverBaseURL = "http://localhost:7681"
    static let serverPort = 7681
    #else
    static let serverBaseURL = "http://localhost:7680"
    static let serverPort = 7680
    #endif
    static let autoRefreshInterval: TimeInterval = 300
    static let healthCheckInterval: TimeInterval = 30
    static let maxHeatmapWeeks = 52
}
