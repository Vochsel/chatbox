import SwiftUI
import WidgetKit

@main
struct ChatboxWidgets: WidgetBundle {
  var body: some Widget {
    RecentChatsWidget()
    UnreadWidget()
  }
}

struct ChatsEntry: TimelineEntry {
  let date: Date
  let data: WidgetData
}

struct ChatsProvider: TimelineProvider {
  func placeholder(in context: Context) -> ChatsEntry {
    ChatsEntry(date: .now, data: .preview)
  }

  func getSnapshot(in context: Context, completion: @escaping (ChatsEntry) -> Void) {
    let data = SharedStore.load()
    completion(ChatsEntry(date: .now, data: context.isPreview && data.chats.isEmpty ? .preview : data))
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<ChatsEntry>) -> Void) {
    // The app reloads the widget whenever messages change; this is a fallback.
    let entry = ChatsEntry(date: .now, data: SharedStore.load())
    completion(Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(30 * 60))))
  }
}

// MARK: - Recent chats (home screen)

struct RecentChatsWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "RecentChats", provider: ChatsProvider()) { entry in
      RecentChatsView(entry: entry)
        .containerBackground(Color("$widgetBackground"), for: .widget)
    }
    .configurationDisplayName("Recent Chats")
    .description("Your latest conversations with people and agents.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
  }
}

struct Avatar: View {
  let chat: WidgetChat
  let size: CGFloat

  var body: some View {
    ZStack {
      Circle().fill(
        LinearGradient(
          colors: chat.agent ? [Color("agentTop"), Color("agentBottom")] : [Color("personTop"), Color("personBottom")],
          startPoint: .top, endPoint: .bottom))
      if chat.agent {
        Image(systemName: "sparkles").font(.system(size: size * 0.42, weight: .semibold)).foregroundStyle(.white)
      } else {
        Text(chat.initials).font(.system(size: size * 0.4, weight: .semibold, design: .rounded)).foregroundStyle(.white)
      }
    }
    .frame(width: size, height: size)
  }
}

struct ChatRow: View {
  let chat: WidgetChat

  var body: some View {
    Link(destination: chatURL(chat.id)) {
      HStack(spacing: 10) {
        Avatar(chat: chat, size: 38)
        VStack(alignment: .leading, spacing: 1) {
          HStack {
            Text(chat.title).font(.subheadline.weight(chat.unread > 0 ? .bold : .semibold)).lineLimit(1)
            Spacer(minLength: 4)
            Text(chat.time).font(.caption2).foregroundStyle(.secondary)
          }
          Text(chat.preview).font(.caption).foregroundStyle(chat.unread > 0 ? Color.primary : Color.secondary).lineLimit(1)
        }
        if chat.unread > 0 {
          Circle().fill(Color.accentColor).frame(width: 8, height: 8)
        }
      }
    }
  }
}

struct RecentChatsView: View {
  @Environment(\.widgetFamily) var family
  let entry: ChatsEntry

  var body: some View {
    let chats = entry.data.chats
    if chats.isEmpty {
      VStack(spacing: 6) {
        Image(systemName: "bubble.left.and.bubble.right.fill").font(.title2).foregroundStyle(Color.accentColor)
        Text("No conversations yet").font(.caption).foregroundStyle(.secondary)
      }
    } else if family == .systemSmall, let first = chats.first {
      VStack(alignment: .leading, spacing: 6) {
        HStack {
          Avatar(chat: first, size: 40)
          Spacer()
          if entry.data.unread > 0 {
            Text("\(entry.data.unread)")
              .font(.caption.weight(.bold)).foregroundStyle(.white)
              .padding(.horizontal, 7).padding(.vertical, 2)
              .background(Capsule().fill(Color.accentColor))
          }
        }
        Spacer(minLength: 0)
        Text(first.title).font(.subheadline.weight(.semibold)).lineLimit(1)
        Text(first.preview).font(.caption).foregroundStyle(.secondary).lineLimit(3)
      }
      .widgetURL(chatURL(first.id))
    } else {
      let count = family == .systemLarge ? 6 : 2
      VStack(alignment: .leading, spacing: family == .systemLarge ? 10 : 8) {
        HStack {
          Text("Messages").font(.headline)
          Spacer()
          if entry.data.unread > 0 {
            Text("\(entry.data.unread) unread").font(.caption.weight(.semibold)).foregroundStyle(Color.accentColor)
          }
        }
        ForEach(chats.prefix(count)) { chat in ChatRow(chat: chat) }
        Spacer(minLength: 0)
      }
    }
  }
}

// MARK: - Unread count (lock screen and home screen)

struct UnreadWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "Unread", provider: ChatsProvider()) { entry in
      UnreadView(entry: entry)
        .containerBackground(Color("$widgetBackground"), for: .widget)
    }
    .configurationDisplayName("Unread")
    .description("How many messages are waiting, and the latest one.")
    .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryInline])
  }
}

struct UnreadView: View {
  @Environment(\.widgetFamily) var family
  let entry: ChatsEntry

  var body: some View {
    switch family {
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Image(systemName: "message.fill").font(.caption)
          Text("\(entry.data.unread)").font(.headline.weight(.bold))
        }
      }
    case .accessoryInline:
      Label(entry.data.unread == 1 ? "1 unread message" : "\(entry.data.unread) unread messages", systemImage: "message.fill")
    default:
      if let latest = entry.data.chats.first {
        VStack(alignment: .leading, spacing: 1) {
          Label(latest.title, systemImage: "message.fill").font(.headline).lineLimit(1)
          Text(latest.preview).font(.caption).lineLimit(2)
        }
        .widgetURL(chatURL(latest.id))
      } else {
        Label("No messages", systemImage: "message")
      }
    }
  }
}
