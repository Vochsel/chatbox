import type { WidgetTaskHandlerProps } from "react-native-android-widget";
import { RecentChatsWidget } from "./RecentChatsWidget";
import { loadWidgetData } from "./storage";

/** Android calls this, headless, whenever a widget is added, resized or refreshed. */
export async function widgetTaskHandler({ widgetInfo, widgetAction, renderWidget }: WidgetTaskHandlerProps) {
  if (widgetAction === "WIDGET_DELETED" || widgetAction === "WIDGET_CLICK") return;
  const data = await loadWidgetData();
  renderWidget(<RecentChatsWidget data={data} height={widgetInfo.height} />);
}
