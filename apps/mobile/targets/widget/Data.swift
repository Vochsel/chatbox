import Foundation

/// Written by the app (src/widgets/data.ts) into the shared App Group.
struct WidgetChat: Codable, Identifiable, Hashable {
  let id: String
  let title: String
  let preview: String
  let time: String
  let unread: Int
  let initials: String
  let agent: Bool
}

struct WidgetData: Codable {
  let unread: Int
  let chats: [WidgetChat]
  let updatedAt: String

  static let empty = WidgetData(unread: 0, chats: [], updatedAt: "")

  static let preview = WidgetData(
    unread: 3,
    chats: [
      WidgetChat(id: "1", title: "Weather", preview: "Sunny, 72° by noon. Bring sunglasses.", time: "9:41 AM", unread: 1, initials: "WE", agent: true),
      WidgetChat(id: "2", title: "Alex Rivera", preview: "See you at 7!", time: "9:12 AM", unread: 2, initials: "AR", agent: false),
      WidgetChat(id: "3", title: "Trip Planning", preview: "Concierge: Booked the 6:05 train.", time: "Yesterday", unread: 0, initials: "TP", agent: false),
      WidgetChat(id: "4", title: "Code Review", preview: "LGTM, two nits on the PR.", time: "Monday", unread: 0, initials: "CR", agent: true),
    ],
    updatedAt: ""
  )
}

enum SharedStore {
  /// The app's bundle id is this extension's id without ".widget".
  static var appGroup: String {
    let id = Bundle.main.bundleIdentifier ?? "app.chatbox.mobile.widget"
    let base = id.hasSuffix(".widget") ? String(id.dropLast(".widget".count)) : id
    return "group.\(base)"
  }

  static func load() -> WidgetData {
    guard
      let defaults = UserDefaults(suiteName: appGroup),
      let json = defaults.string(forKey: "chatbox.widget"),
      let data = json.data(using: .utf8),
      let decoded = try? JSONDecoder().decode(WidgetData.self, from: data)
    else { return .empty }
    return decoded
  }
}

func chatURL(_ id: String) -> URL {
  URL(string: "chatbox://chat/\(id)")!
}
