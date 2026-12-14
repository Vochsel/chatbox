import type { WidgetData } from "./data";

/** Web has no home screen widgets. */
export async function syncWidgets(_data: WidgetData): Promise<void> {}

export async function clearWidgets(): Promise<void> {}
