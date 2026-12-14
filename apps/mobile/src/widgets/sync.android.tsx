import { requestWidgetUpdate } from "react-native-android-widget";
import type { WidgetData } from "./data";
import { RecentChatsWidget } from "./RecentChatsWidget";
import { saveWidgetData } from "./storage";

export async function syncWidgets(data: WidgetData): Promise<void> {
  await saveWidgetData(data);
  await requestWidgetUpdate({
    widgetName: "RecentChats",
    renderWidget: (info) => <RecentChatsWidget data={data} height={info.height} />,
  });
}

export async function clearWidgets(): Promise<void> {
  await syncWidgets({ unread: 0, chats: [], updatedAt: new Date().toISOString() });
}
