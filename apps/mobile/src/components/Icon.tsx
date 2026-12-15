import { SymbolView, type AndroidSymbol, type SFSymbol, type SymbolWeight } from "expo-symbols";
import type { ColorValue, StyleProp, ViewStyle } from "react-native";

/** SF Symbols on iOS, Material Symbols on Android and web. */
const ICONS = {
  compose: ["square.and.pencil", "edit_square"],
  search: ["magnifyingglass", "search"],
  plus: ["plus", "add"],
  send: ["arrow.up", "arrow_upward"],
  mic: ["mic.fill", "mic"],
  camera: ["camera.fill", "photo_camera"],
  photos: ["photo.on.rectangle.angled", "image"],
  file: ["doc.fill", "description"],
  paperclip: ["paperclip", "attach_file"],
  play: ["play.fill", "play_arrow"],
  pause: ["pause.fill", "pause"],
  stop: ["stop.fill", "stop"],
  close: ["xmark", "close"],
  closeCircle: ["xmark.circle.fill", "cancel"],
  info: ["info.circle", "info"],
  person: ["person.fill", "person"],
  personCircle: ["person.crop.circle", "account_circle"],
  personAdd: ["person.badge.plus", "person_add"],
  group: ["person.2.fill", "group"],
  agent: ["sparkles", "auto_awesome"],
  muted: ["bell.slash.fill", "notifications_off"],
  bell: ["bell.fill", "notifications"],
  pin: ["pin.fill", "push_pin"],
  unpin: ["pin.slash.fill", "keep_off"],
  trash: ["trash.fill", "delete"],
  reply: ["arrowshape.turn.up.left", "reply"],
  copy: ["doc.on.doc", "content_copy"],
  edit: ["pencil", "edit"],
  undo: ["arrow.uturn.backward", "undo"],
  chevronLeft: ["chevron.left", "arrow_back"],
  chevronRight: ["chevron.right", "chevron_right"],
  chevronDown: ["chevron.down", "keyboard_arrow_down"],
  check: ["checkmark", "check"],
  circle: ["circle", "radio_button_unchecked"],
  checkCircle: ["checkmark.circle.fill", "check_circle"],
  gear: ["gear", "settings"],
  key: ["key.fill", "key"],
  link: ["link", "link"],
  warning: ["exclamationmark.circle.fill", "error"],
  report: ["exclamationmark.bubble", "report"],
  waveform: ["waveform", "graphic_eq"],
  emoji: ["face.smiling", "add_reaction"],
  more: ["ellipsis", "more_horiz"],
  share: ["square.and.arrow.up", "ios_share"],
  bubbles: ["bubble.left.and.bubble.right.fill", "forum"],
  logout: ["rectangle.portrait.and.arrow.right", "logout"],
  plusCircle: ["plus.circle.fill", "add_circle"],
  minusCircle: ["minus.circle.fill", "do_not_disturb_on"],
  bolt: ["bolt.fill", "bolt"],
  hidden: ["eye.slash", "visibility_off"],
  webhook: ["point.3.connected.trianglepath.dotted", "webhook"],
  refresh: ["arrow.clockwise", "refresh"],
  download: ["arrow.down.circle", "download"],
} as const satisfies Record<string, readonly [SFSymbol, AndroidSymbol]>;

export type IconName = keyof typeof ICONS;

export function Icon({
  name,
  size = 22,
  color,
  weight,
  style,
}: {
  name: IconName;
  size?: number;
  color?: ColorValue;
  weight?: SymbolWeight;
  style?: StyleProp<ViewStyle>;
}) {
  const [ios, material] = ICONS[name];
  return (
    <SymbolView
      name={{ ios, android: material, web: material }}
      size={size}
      tintColor={color}
      weight={weight}
      style={style}
      resizeMode="scaleAspectFit"
    />
  );
}
