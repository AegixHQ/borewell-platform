/**
 * The Field Console UI kit for the native app - the same visual language as
 * apps/web-app/src/components (see docs/adr/0005-field-console-ui.md).
 *
 * Deliberately dependency-free: no icon library, no SVG, no navigation
 * package. Everything here is core react-native, so the app keeps running
 * in Expo Go with no native build and no version-pinning guesswork.
 * Icons are drawn from Views for the same reason - see Icon below.
 *
 * Every interactive primitive here carries its own pressed / hover / focus /
 * disabled states and accessibility role, so screens get them for free and
 * stay consistent. Screens should compose these rather than style Pressables
 * by hand.
 */
import { createContext, useContext, useEffect, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { colors, layout, radii } from "../theme";

// Keyboard focus ring. Only drawn when a control has keyboard focus (web,
// hardware keyboards, TV remotes) - never on touch. The white inner outline
// and dark outer halo keep it visible on both light and dark surfaces.
const FOCUS_RING = {
  outlineColor: "#FFFFFF",
  outlineWidth: 2,
  outlineStyle: "solid",
  outlineOffset: 2,
  boxShadow: "0px 0px 0px 4px #141619",
};

// On the web, react-native-web reports `focused` after a mouse click or a tap
// too, which would leave a ring on whatever was last pressed. There the ring
// comes from CSS :focus-visible instead (keyboard focus only); on a device
// `focused` only happens with a keyboard or TV remote, so the style is used.
if (Platform.OS === "web" && typeof document !== "undefined" && !document.getElementById("bw-focus-ring")) {
  const css = document.createElement("style");
  css.id = "bw-focus-ring";
  css.textContent = `[role="button"]:focus-visible,[role="tab"]:focus-visible,[role="radio"]:focus-visible{outline:2px solid #fff !important;outline-offset:2px;box-shadow:0 0 0 4px #141619 !important}`;
  document.head.appendChild(css);
}

/** Focus ring style for a Pressable's `focused` state (native only - see above). */
export function focusRing(focused) {
  return focused && Platform.OS !== "web" ? FOCUS_RING : null;
}

export function Screen({ children, dark, style, scroll = true, contentStyle, onRefresh, refreshing = false }) {
  const background = dark ? colors.chrome : colors.ground;
  if (!scroll) {
    return <View style={[{ flex: 1, backgroundColor: background }, style]}>{children}</View>;
  }
  // KeyboardAvoidingView on both platforms: Expo's translucent status bar
  // (the default) stops Android's own resize from lifting the form, and the
  // Expo config docs say to use KeyboardAvoidingView in that case.
  return (
    <KeyboardAvoidingView behavior="padding" style={[{ flex: 1, backgroundColor: background }, style]}>
      <ScrollView
        contentContainerStyle={[
          // One readable column: full width on a phone, centred and capped on
          // a tablet or desktop browser.
          { padding: 20, paddingBottom: 120, gap: 14, width: "100%", maxWidth: layout.content, alignSelf: "center" },
          contentStyle,
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        refreshControl={
          onRefresh ? (
            <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.ink} colors={[colors.ink]} />
          ) : undefined
        }
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

export function Title({ children, size = 30, dark, style, numberOfLines }) {
  return (
    <Text
      accessibilityRole="header"
      numberOfLines={numberOfLines}
      style={[{ fontSize: size, fontWeight: "800", letterSpacing: size > 22 ? -0.8 : -0.4, color: dark ? "#fff" : colors.ink }, style]}
    >
      {children}
    </Text>
  );
}

export function Body({ children, muted, dark, size = 15, weight = "400", style, numberOfLines }) {
  const color = muted ? (dark ? colors.onChromeMuted : colors.muted) : dark ? "#fff" : colors.ink;
  return (
    <Text numberOfLines={numberOfLines} style={[{ fontSize: size, fontWeight: weight, color, lineHeight: size * 1.4 }, style]}>
      {children}
    </Text>
  );
}

export function Eyebrow({ children, dark }) {
  // Interpolated children ("Stage {n} of {m}") arrive as an array, and
  // String([...]) would join them with commas.
  const text = (Array.isArray(children) ? children.flat(3).join("") : String(children ?? "")).toUpperCase();
  return (
    <Text style={{ fontSize: 12, letterSpacing: 1.1, fontWeight: "700", color: dark ? colors.onChromeMuted : colors.muted }}>
      {text}
    </Text>
  );
}

export function Amount({ children, size = 28, color = colors.ink, style }) {
  return (
    <Text style={[{ fontSize: size, fontWeight: "800", letterSpacing: -1, color, fontVariant: ["tabular-nums"] }, style]}>
      {children}
    </Text>
  );
}

/** A section heading inside a screen: title, optional count and a right-hand action. */
export function SectionTitle({ children, count, right, style }) {
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 6 }, style]}>
      <Title size={19} style={{ flexShrink: 1 }}>{children}</Title>
      {count !== undefined && (
        <View style={{ backgroundColor: colors.sunk, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
          <Text style={{ fontSize: 12, fontWeight: "700", color: colors.ink2, fontVariant: ["tabular-nums"] }}>{count}</Text>
        </View>
      )}
      <View style={{ flex: 1 }} />
      {right}
    </View>
  );
}

export function Card({ children, dark, style, onPress, accessibilityLabel, accessibilityHint }) {
  const base = { backgroundColor: dark ? colors.chrome : colors.surface, borderRadius: radii.xl, padding: 18, gap: 12 };
  if (!onPress) return <View style={[base, style]}>{children}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={({ pressed, hovered, focused }) => [
        base,
        style,
        hovered && !pressed && { boxShadow: "0px 6px 18px rgba(20, 22, 25, 0.08)" },
        pressed && { opacity: 0.9, transform: [{ scale: 0.99 }] },
        focusRing(focused),
      ]}
    >
      {children}
    </Pressable>
  );
}

export function Inset({ children, dark, style }) {
  return (
    <View style={[{ backgroundColor: dark ? colors.chrome3 : colors.ground, borderRadius: radii.lg, padding: 14, gap: 8 }, style]}>
      {children}
    </View>
  );
}

export function Row({ children, gap = 10, style, align = "center" }) {
  return <View style={[{ flexDirection: "row", alignItems: align, gap }, style]}>{children}</View>;
}

export function Divider({ dark, style }) {
  return <View style={[{ height: 1, backgroundColor: dark ? colors.chrome3 : colors.line }, style]} />;
}

const BUTTON_PALETTE = {
  dark: { bg: colors.chrome, fg: "#fff", trail: colors.saffron, trailFg: colors.chrome },
  saffron: { bg: colors.saffron, fg: colors.chrome, trail: colors.chrome, trailFg: colors.saffron },
  light: { bg: colors.surface, fg: colors.ink, trail: colors.saffron, trailFg: colors.chrome },
  ghostDark: { bg: colors.chrome3, fg: "#fff", trail: colors.saffron, trailFg: colors.chrome },
  // Only for confirming something that can't be taken back (decline, reject).
  danger: { bg: colors.red, fg: "#fff", trail: colors.surface, trailFg: colors.red },
};

export function Button({
  title, onPress, variant = "dark", disabled, busy, trailing, style, size = "md", accessibilityLabel, accessibilityHint,
}) {
  const palette = BUTTON_PALETTE[variant] || BUTTON_PALETTE.dark;
  // 44 pt is the smallest comfortable touch target; "sm" used to be 40.
  const height = size === "lg" ? 56 : size === "sm" ? 44 : 50;
  const inactive = disabled || busy;
  return (
    <Pressable
      onPress={inactive ? undefined : onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel || title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      style={({ pressed, hovered, focused }) => [
        {
          height,
          borderRadius: 999,
          backgroundColor: palette.bg,
          paddingLeft: 20,
          paddingRight: trailing ? 6 : 20,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: trailing ? "space-between" : "center",
          opacity: disabled ? 0.45 : pressed ? 0.85 : hovered && !inactive ? 0.93 : 1,
          gap: 10,
          cursor: inactive ? "default" : "pointer",
        },
        pressed && !inactive && { transform: [{ scale: 0.98 }] },
        variant === "light" && { borderWidth: 1, borderColor: hovered && !inactive ? colors.ink2 : colors.line },
        focusRing(focused),
        style,
      ]}
    >
      {busy ? (
        <ActivityIndicator color={palette.fg} />
      ) : (
        <Text numberOfLines={1} style={{ color: palette.fg, fontSize: size === "sm" ? 14 : 16, fontWeight: "700", flexShrink: 1 }}>
          {title}
        </Text>
      )}
      {trailing && !busy && (
        <View
          style={{
            width: height - 12,
            height: height - 12,
            borderRadius: 999,
            backgroundColor: palette.trail,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Icon name="arrowRight" size={18} color={palette.trailFg} />
        </View>
      )}
    </Pressable>
  );
}

const TONES = {
  neutral: [colors.sunk, colors.ink2],
  saffron: [colors.saffronSoft, colors.saffronInk],
  green: [colors.greenSoft, colors.green],
  red: [colors.redSoft, colors.red],
  slate: [colors.slateSoft, colors.slate],
};

export function Badge({ children, tone = "neutral" }) {
  const [bg, fg] = TONES[tone] || TONES.neutral;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, flexShrink: 0 }}>
      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: fg }} />
      <Text numberOfLines={1} style={{ color: fg, fontSize: 12, fontWeight: "700" }}>{children}</Text>
    </View>
  );
}

/** Segmented filters / single choice. Each pill is a tab with a selected state. */
export function Pills({ value, onChange, options, dark, accessibilityLabel }) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 8, paddingRight: 8, paddingVertical: 2 }}
    >
      {options.map((option) => {
        const active = option.value === value;
        const fg = active ? (dark ? colors.chrome : "#fff") : dark ? "#fff" : colors.ink2;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={option.count !== undefined ? `${option.label}, ${option.count}` : option.label}
            style={({ pressed, hovered, focused }) => [
              {
                height: 40,
                paddingHorizontal: 16,
                borderRadius: 999,
                alignItems: "center",
                justifyContent: "center",
                flexDirection: "row",
                gap: 6,
                backgroundColor: active ? (dark ? colors.saffron : colors.chrome) : dark ? colors.chrome3 : colors.surface,
                borderWidth: !active && !dark ? 1 : 0,
                borderColor: hovered && !active ? colors.ink2 : colors.line,
                opacity: pressed ? 0.8 : 1,
                cursor: "pointer",
              },
              focusRing(focused),
            ]}
          >
            <Text style={{ fontWeight: "700", fontSize: 14, color: fg }}>{option.label}</Text>
            {option.count !== undefined && (
              <Text style={{ fontSize: 12, fontWeight: "700", opacity: active ? 0.8 : 1, color: active ? fg : dark ? colors.onChromeMuted : colors.muted, fontVariant: ["tabular-nums"] }}>
                {option.count}
              </Text>
            )}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// Field hands its label, hint and error to the Input inside it, so the input
// is announced with its label and draws its own error border - no screen has
// to wire accessibility labels by hand.
const FieldContext = createContext(null);

export function Field({ label, hint, error, optional, children }) {
  return (
    <FieldContext.Provider value={{ label, hint, error }}>
      <View style={{ gap: 6 }}>
        {!!label && (
          <Text style={{ fontSize: 13, fontWeight: "700", color: colors.ink2, paddingLeft: 4 }}>
            {label}
            {optional && <Text style={{ fontWeight: "500", color: colors.muted }}> · Optional</Text>}
          </Text>
        )}
        {children}
        {!!error && (
          <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "flex-start", gap: 6, paddingLeft: 4 }}>
            <View style={{ marginTop: 1 }}><Icon name="info" size={15} color={colors.red} /></View>
            <Text style={{ fontSize: 13, color: colors.red, fontWeight: "600", flex: 1, lineHeight: 18 }}>{error}</Text>
          </View>
        )}
        {!error && !!hint && <Text style={{ fontSize: 13, color: colors.muted, paddingLeft: 4, lineHeight: 18 }}>{hint}</Text>}
      </View>
    </FieldContext.Provider>
  );
}

export function Input(props) {
  const field = useContext(FieldContext);
  const [focused, setFocused] = useState(false);
  const { invalid, onFocus, onBlur, style, ...rest } = props;
  const hasError = invalid || !!field?.error;
  const disabled = props.editable === false;
  return (
    <TextInput
      placeholderTextColor={colors.muted}
      accessibilityLabel={typeof field?.label === "string" ? field.label : undefined}
      accessibilityHint={field?.error || field?.hint || undefined}
      {...rest}
      onFocus={(e) => { setFocused(true); onFocus?.(e); }}
      onBlur={(e) => { setFocused(false); onBlur?.(e); }}
      style={[
        {
          height: 52,
          borderRadius: radii.md,
          // Surface, not ground: an input filled with the page colour is
          // invisible on the screens whose background IS ground.
          backgroundColor: disabled ? colors.sunk : colors.surface,
          borderWidth: 1,
          borderColor: hasError ? colors.red : focused ? colors.ink : colors.line,
          paddingHorizontal: 16,
          fontSize: 16,
          color: disabled ? colors.muted : colors.ink,
          // The border change is the focus indicator; drop the browser's own.
          outlineStyle: "none",
        },
        focused && { boxShadow: `0px 0px 0px 3px ${hasError ? colors.redSoft : colors.saffronSoft}` },
        props.multiline && { height: 96, paddingTop: 14, textAlignVertical: "top" },
        style,
      ]}
    />
  );
}

/**
 * Inline message. `action` adds a button on the right (most often "Try
 * again" on a failed load) so an error never leaves someone stuck.
 */
export function Alert({ children, tone = "error", style, action }) {
  const map = { error: [colors.redSoft, colors.red], info: [colors.saffronSoft, colors.saffronInk], ok: [colors.greenSoft, colors.green] };
  const [bg, fg] = map[tone] || map.error;
  return (
    <View
      accessibilityRole={tone === "error" ? "alert" : undefined}
      accessibilityLiveRegion={tone === "error" ? "assertive" : "polite"}
      style={[{ backgroundColor: bg, borderRadius: radii.md, padding: 12, flexDirection: "row", alignItems: "flex-start", gap: 10 }, style]}
    >
      <View style={{ marginTop: 1 }}><Icon name={tone === "ok" ? "check" : "info"} size={18} color={fg} /></View>
      <Text style={{ color: fg, fontSize: 14, fontWeight: "600", flex: 1, lineHeight: 20 }}>{children}</Text>
      {action && (
        <Pressable
          onPress={action.busy ? undefined : action.onPress}
          accessibilityRole="button"
          accessibilityLabel={action.label}
          hitSlop={10}
          style={({ pressed, focused }) => [
            { alignSelf: "center", paddingHorizontal: 12, height: 32, borderRadius: 999, borderWidth: 1.5, borderColor: fg, justifyContent: "center", opacity: pressed ? 0.7 : 1 },
            focusRing(focused),
          ]}
        >
          {action.busy
            ? <ActivityIndicator size="small" color={fg} />
            : <Text style={{ color: fg, fontSize: 13, fontWeight: "800" }}>{action.label}</Text>}
        </Pressable>
      )}
    </View>
  );
}

/**
 * A failed load with a retry. Pass the useLoad result: `<LoadError load={jobs} />`.
 * While earlier data is still on screen the message says so, rather than
 * implying the list below is current.
 */
export function LoadError({ load, error, onRetry, style }) {
  const err = error || load?.error;
  if (!err) return null;
  const retry = onRetry || (load ? () => load.reload() : undefined);
  const message = err.message || String(err);
  return (
    <Alert
      style={style}
      action={retry ? { label: "Try again", onPress: retry, busy: load?.loading } : undefined}
    >
      {load?.isStale ? `Couldn't refresh - showing what was loaded last. ${message}` : message}
    </Alert>
  );
}

export function EmptyState({ title, children, action, icon = "inbox" }) {
  return (
    <View style={{ alignItems: "center", gap: 10, paddingVertical: 28, paddingHorizontal: 8 }}>
      <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: colors.ground, alignItems: "center", justifyContent: "center" }}>
        <Icon name={icon} size={24} color={colors.ink} />
      </View>
      <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: "700", color: colors.ink, textAlign: "center" }}>{title}</Text>
      {children && <Body muted style={{ textAlign: "center", maxWidth: 300 }}>{children}</Body>}
      {action && <View style={{ marginTop: 6, alignSelf: "stretch", alignItems: "center" }}>{action}</View>}
    </View>
  );
}

export function Loading({ label = "Loading…", dark }) {
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} style={{ flexDirection: "row", alignItems: "center", gap: 10, padding: 20 }}>
      <ActivityIndicator color={dark ? "#fff" : colors.ink} />
      <Body muted dark={dark}>{label}</Body>
    </View>
  );
}

// One gentle pulse shared by every skeleton block. Skipped when the person
// has asked their device to reduce motion.
function usePulse() {
  const [value] = useState(() => new Animated.Value(1));
  useEffect(() => {
    let loop;
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled?.()
      .catch(() => false)
      .then((reduce) => {
        if (cancelled || reduce) return;
        loop = Animated.loop(
          Animated.sequence([
            Animated.timing(value, { toValue: 0.45, duration: 700, useNativeDriver: Platform.OS !== "web" }),
            Animated.timing(value, { toValue: 1, duration: 700, useNativeDriver: Platform.OS !== "web" }),
          ])
        );
        loop.start();
      });
    return () => { cancelled = true; loop?.stop(); };
  }, [value]);
  return value;
}

export function SkeletonBlock({ width = "100%", height = 14, radius = 7, style }) {
  const opacity = usePulse();
  return <Animated.View style={[{ width, height, borderRadius: radius, backgroundColor: colors.sunk, opacity }, style]} />;
}

/**
 * Placeholder cards shaped like the list that is loading, so the layout
 * doesn't jump when the data lands.
 */
export function SkeletonList({ count = 3, label = "Loading…", tile = true }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={{ gap: 14 }}>
      {Array.from({ length: count }, (_, i) => (
        <View key={i} style={{ backgroundColor: colors.surface, borderRadius: radii.xl, padding: 18, gap: 12 }}>
          <Row gap={12}>
            {tile && <SkeletonBlock width={44} height={44} radius={14} />}
            <View style={{ flex: 1, gap: 8 }}>
              <SkeletonBlock width={i % 2 ? "55%" : "70%"} height={15} />
              <SkeletonBlock width="40%" height={11} />
            </View>
            <SkeletonBlock width={64} height={22} radius={11} />
          </Row>
        </View>
      ))}
    </View>
  );
}

export function Sheet({ visible, title, onClose, children, actions }) {
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior="padding"
        style={{ flex: 1, backgroundColor: "rgba(20,22,25,0.45)", justifyContent: "flex-end", alignItems: "center" }}
      >
        {/* Tapping outside the sheet closes it, like the close button. */}
        <Pressable
          onPress={onClose}
          accessible={false}
          style={StyleSheet.absoluteFill}
        />
        {/* Surface, not ground: insets inside a sheet are ground, and a
            ground-on-ground sheet loses them. */}
        <View
          accessibilityViewIsModal
          style={{
            backgroundColor: colors.surface,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            padding: 20,
            paddingTop: 10,
            paddingBottom: 34,
            maxHeight: "92%",
            width: "100%",
            maxWidth: layout.sheet,
            gap: 14,
          }}
        >
          <View style={{ alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line }} />
          <Row align="flex-start">
            <View style={{ flex: 1, paddingTop: 6 }}>
              <Title size={22} numberOfLines={2}>{title}</Title>
            </View>
            <IconButton name="close" label="Close" onPress={onClose} />
          </Row>
          <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          {actions}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/**
 * Yes/no before anything that can't be undone. `tone="danger"` paints the
 * confirm button red for declines and rejections.
 */
export function Confirm({ visible, title, body, confirmLabel, cancelLabel = "Cancel", onConfirm, onClose, busy, error, tone, children }) {
  return (
    <Sheet
      visible={visible}
      title={title}
      onClose={busy ? undefined : onClose}
      actions={
        <Row gap={10}>
          <Button title={cancelLabel} variant="light" onPress={onClose} disabled={busy} style={{ flex: 1 }} />
          <Button title={confirmLabel} variant={tone === "danger" ? "danger" : "dark"} onPress={onConfirm} busy={busy} style={{ flex: 1.4 }} />
        </Row>
      }
    >
      {!!body && <Body muted>{body}</Body>}
      {children}
      {!!error && <Alert>{error}</Alert>}
    </Sheet>
  );
}

export function Toast({ message, tone = "ok" }) {
  if (!message) return null;
  return (
    <View
      style={{ pointerEvents: "none", position: "absolute", left: 20, right: 20, bottom: 104, alignItems: "center" }}
    >
      <View
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        style={[
          { backgroundColor: colors.chrome, borderRadius: 999, paddingHorizontal: 20, paddingVertical: 12, flexDirection: "row", alignItems: "center", gap: 10, maxWidth: layout.tabBar },
          shadow.pop,
        ]}
      >
        <View style={{ width: 18, height: 18, borderRadius: 9, backgroundColor: tone === "error" ? colors.red : colors.saffron, alignItems: "center", justifyContent: "center" }}>
          <Icon name={tone === "error" ? "close" : "check"} size={11} color={tone === "error" ? "#fff" : colors.chrome} />
        </View>
        <Text style={{ color: "#fff", fontWeight: "700", flexShrink: 1 }}>{message}</Text>
      </View>
    </View>
  );
}

export function KeyValue({ k, v, dark }) {
  return (
    <View style={{ gap: 2 }}>
      <Body size={13} muted dark={dark}>{k}</Body>
      <Body size={16} weight="700" dark={dark} style={{ fontVariant: ["tabular-nums"] }}>{v}</Body>
    </View>
  );
}

/** A small number tile for dashboards: label + icon, the figure, a caption. */
export function StatTile({ label, value, sub, icon, onPress }) {
  const inner = (
    <>
      <Row>
        <Body size={12} muted numberOfLines={1} style={{ flex: 1 }}>{label}</Body>
        {icon && <Icon name={icon} size={15} color={colors.muted} />}
      </Row>
      <Amount size={24}>{value}</Amount>
      {!!sub && <Body size={12} muted numberOfLines={1}>{sub}</Body>}
    </>
  );
  const base = { flex: 1, minWidth: 0, backgroundColor: colors.surface, borderRadius: radii.lg, padding: 14, gap: 6 };
  if (!onPress) return <View style={base}>{inner}</View>;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}${sub ? `, ${sub}` : ""}`}
      style={({ pressed, hovered, focused }) => [
        base,
        hovered && !pressed && { boxShadow: "0px 6px 18px rgba(20, 22, 25, 0.08)" },
        pressed && { opacity: 0.85 },
        focusRing(focused),
      ]}
    >
      {inner}
    </Pressable>
  );
}

/** One line of a quotation: label, dotted leader, amount. */
export function ReceiptRow({ label, amount, dark }) {
  return (
    <Row>
      <Body size={14} dark={dark} style={{ flexShrink: 1 }}>{label}</Body>
      <View style={{ flex: 1, minWidth: 12, height: 1, marginHorizontal: 8, backgroundColor: dark ? colors.chrome3 : colors.line }} />
      <Body size={14} weight="700" dark={dark} style={{ fontVariant: ["tabular-nums"] }}>{amount}</Body>
    </Row>
  );
}

/** The dark "Total estimate" bar under a quotation. */
export function TotalBar({ label = "Total estimate", amount }) {
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${amount}`}
      style={{ flexDirection: "row", alignItems: "center", backgroundColor: colors.chrome, borderRadius: 16, padding: 16, gap: 10 }}
    >
      <Body size={15} weight="600" dark style={{ flexShrink: 1 }}>{label}</Body>
      <View style={{ flex: 1 }} />
      <Amount size={24} color={colors.saffron}>{amount}</Amount>
    </View>
  );
}

/** One choice in a single-select list (job type, etc.), announced as a radio. */
export function OptionRow({ title, hint, selected, onPress, icon }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: !!selected }}
      accessibilityLabel={hint ? `${title}. ${hint}` : title}
      style={({ pressed, hovered, focused }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          padding: 12,
          borderRadius: 18,
          backgroundColor: selected ? colors.ground : hovered ? colors.ground : "transparent",
          borderWidth: 2,
          borderColor: selected ? colors.ink : "transparent",
          opacity: pressed ? 0.85 : 1,
          cursor: "pointer",
        },
        focusRing(focused),
      ]}
    >
      <Tile tone={selected ? "saffron" : "ground"}>{icon}</Tile>
      <View style={{ flex: 1, gap: 1 }}>
        <Body size={16} weight="700">{title}</Body>
        {!!hint && <Body size={13} muted>{hint}</Body>}
      </View>
      <View
        style={{
          width: 22, height: 22, borderRadius: 11, borderWidth: 2,
          borderColor: selected ? colors.ink : colors.line,
          backgroundColor: selected ? colors.ink : "transparent",
          alignItems: "center", justifyContent: "center",
        }}
      >
        {selected && <Icon name="check" size={12} color="#fff" />}
      </View>
    </Pressable>
  );
}

export function Avatar({ initials, size = 42, tone = "saffron" }) {
  const bg = tone === "saffron" ? colors.saffron : colors.sunk;
  const fg = tone === "saffron" ? colors.chrome : colors.ink2;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}
    >
      <Text style={{ color: fg, fontWeight: "800", fontSize: size * 0.36 }}>{initials}</Text>
    </View>
  );
}

export function Tile({ children, tone = "ground", size = 44 }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 14,
        backgroundColor: tone === "saffron" ? colors.saffron : tone === "dark" ? colors.chrome3 : colors.ground,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {children}
    </View>
  );
}

export function IconButton({ name, onPress, dark, dot, size = 44, label }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label || name}
      hitSlop={size < 44 ? (44 - size) / 2 : 0}
      style={({ pressed, hovered, focused }) => [
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: dark ? colors.chrome3 : hovered ? colors.ground : colors.surface,
          borderWidth: dark ? 0 : 1,
          borderColor: hovered ? colors.ink2 : colors.line,
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.7 : 1,
          cursor: "pointer",
        },
        focusRing(focused),
      ]}
    >
      <Icon name={name} size={20} color={dark ? "#fff" : colors.ink} />
      {dot && (
        <View style={{ position: "absolute", top: 9, right: 10, width: 8, height: 8, borderRadius: 4, backgroundColor: colors.saffron }} />
      )}
    </Pressable>
  );
}

/**
 * Icons drawn with Views.
 *
 * react-native-svg would be the obvious choice, but it is a native module
 * whose version has to match the Expo SDK exactly, and the version-check
 * API was unreachable when this was built. Rather than guess a version and
 * hand over an app that may not bundle, these are geometric shapes from
 * core primitives - no dependency, no native build, works in Expo Go.
 * Swap in a real icon set when someone can run `npx expo install
 * react-native-svg` against the live registry.
 */
export function Icon({ name, size = 20, color = colors.ink }) {
  const s = size;
  const bar = (w, h, extra) => ({ position: "absolute", width: w, height: h, backgroundColor: color, borderRadius: Math.min(w, h) / 2, ...extra });
  const wrap = { width: s, height: s, alignItems: "center", justifyContent: "center" };

  switch (name) {
    case "chevronRight":
    case "chevronLeft":
    case "arrowRight":
      return (
        <View style={wrap}>
          {name === "arrowRight" && <View style={bar(s * 0.62, 2, { left: s * 0.1 })} />}
          <View
            style={{
              width: s * 0.34,
              height: s * 0.34,
              borderTopWidth: 2,
              borderRightWidth: 2,
              borderColor: color,
              transform: [{ rotate: name === "chevronLeft" ? "225deg" : "45deg" }],
              marginLeft: name === "chevronLeft" ? s * 0.08 : name === "arrowRight" ? s * 0.28 : 0,
            }}
          />
        </View>
      );
    case "chevronDown":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.34, height: s * 0.34, borderTopWidth: 2, borderRightWidth: 2, borderColor: color, transform: [{ rotate: "135deg" }], marginBottom: s * 0.1 }} />
        </View>
      );
    case "check":
      return (
        <View style={wrap}>
          <View
            style={{
              width: s * 0.3,
              height: s * 0.6,
              borderBottomWidth: 2.4,
              borderRightWidth: 2.4,
              borderColor: color,
              transform: [{ rotate: "45deg" }],
              marginTop: -s * 0.1,
            }}
          />
        </View>
      );
    case "close":
      return (
        <View style={wrap}>
          <View style={bar(s * 0.7, 2, { transform: [{ rotate: "45deg" }] })} />
          <View style={bar(s * 0.7, 2, { transform: [{ rotate: "-45deg" }] })} />
        </View>
      );
    case "plus":
      return (
        <View style={wrap}>
          <View style={bar(s * 0.7, 2.2, {})} />
          <View style={bar(2.2, s * 0.7, {})} />
        </View>
      );
    case "search":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.55, height: s * 0.55, borderRadius: s * 0.3, borderWidth: 2, borderColor: color, marginTop: -s * 0.08, marginLeft: -s * 0.08 }} />
          <View style={bar(s * 0.28, 2, { transform: [{ rotate: "45deg" }], right: s * 0.08, bottom: s * 0.16 })} />
        </View>
      );
    case "pin":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.55, height: s * 0.55, borderRadius: s * 0.3, borderWidth: 2, borderColor: color, marginTop: -s * 0.12 }} />
          <View style={{ position: "absolute", bottom: s * 0.08, width: 0, height: 0, borderLeftWidth: s * 0.14, borderRightWidth: s * 0.14, borderTopWidth: s * 0.22, borderLeftColor: "transparent", borderRightColor: "transparent", borderTopColor: color }} />
        </View>
      );
    case "truck":
      return (
        <View style={wrap}>
          <View style={{ position: "absolute", left: s * 0.04, top: s * 0.28, width: s * 0.48, height: s * 0.32, borderRadius: 2, backgroundColor: color }} />
          <View style={{ position: "absolute", left: s * 0.56, top: s * 0.38, width: s * 0.36, height: s * 0.22, borderRadius: 2, borderTopRightRadius: 5, backgroundColor: color }} />
          <View style={{ position: "absolute", left: s * 0.14, bottom: s * 0.12, width: s * 0.15, height: s * 0.15, borderRadius: s * 0.075, backgroundColor: color }} />
          <View style={{ position: "absolute", right: s * 0.14, bottom: s * 0.12, width: s * 0.15, height: s * 0.15, borderRadius: s * 0.075, backgroundColor: color }} />
        </View>
      );
    case "drop":
      // A square with three round corners and one sharp one, rotated so the
      // sharp corner points up: a water drop. Filled rather than outlined -
      // a 2px outline at 16-20px closes up into a ring.
      return (
        <View style={wrap}>
          <View
            style={{
              width: s * 0.52,
              height: s * 0.52,
              backgroundColor: color,
              borderTopLeftRadius: s * 0.26,
              borderBottomLeftRadius: s * 0.26,
              borderBottomRightRadius: s * 0.26,
              borderTopRightRadius: 1,
              // Sharp corner sits at top-right, i.e. 45 deg clockwise from
              // straight up; -45 deg puts the point at the top.
              transform: [{ rotate: "-45deg" }],
            }}
          />
        </View>
      );
    case "clock":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.72, height: s * 0.72, borderRadius: s * 0.36, borderWidth: 2, borderColor: color }} />
          <View style={bar(2, s * 0.2, { top: s * 0.26 })} />
          <View style={bar(s * 0.18, 2, { left: s * 0.5, top: s * 0.46 })} />
        </View>
      );
    case "inbox":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.78, height: s * 0.6, borderWidth: 2, borderColor: color, borderRadius: 4 }} />
          <View style={bar(s * 0.34, 2, { top: s * 0.5 })} />
        </View>
      );
    case "user":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.36, height: s * 0.36, borderRadius: s * 0.18, borderWidth: 2, borderColor: color, marginTop: -s * 0.16 }} />
          <View style={{ position: "absolute", bottom: s * 0.1, width: s * 0.66, height: s * 0.3, borderTopLeftRadius: s * 0.33, borderTopRightRadius: s * 0.33, borderWidth: 2, borderBottomWidth: 0, borderColor: color }} />
        </View>
      );
    case "logout":
      return (
        <View style={wrap}>
          <View style={{ position: "absolute", left: s * 0.1, width: s * 0.34, height: s * 0.72, borderWidth: 2, borderRightWidth: 0, borderColor: color, borderRadius: 3 }} />
          <View style={bar(s * 0.4, 2, { right: s * 0.06 })} />
          <View style={{ position: "absolute", right: s * 0.06, width: s * 0.22, height: s * 0.22, borderTopWidth: 2, borderRightWidth: 2, borderColor: color, transform: [{ rotate: "45deg" }] }} />
        </View>
      );
    case "bell":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.56, height: s * 0.5, borderWidth: 2, borderColor: color, borderTopLeftRadius: s * 0.28, borderTopRightRadius: s * 0.28, marginBottom: s * 0.12 }} />
          <View style={bar(s * 0.7, 2, { bottom: s * 0.24 })} />
          <View style={bar(s * 0.16, 2, { bottom: s * 0.14 })} />
        </View>
      );
    case "wallet":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.78, height: s * 0.58, borderWidth: 2, borderColor: color, borderRadius: 4 }} />
          <View style={bar(s * 0.16, 4, { right: s * 0.14, top: s * 0.46 })} />
        </View>
      );
    case "board":
      return (
        <View style={wrap}>
          <View style={{ flexDirection: "row", gap: 3, alignItems: "flex-start" }}>
            <View style={{ width: s * 0.16, height: s * 0.62, borderWidth: 2, borderColor: color, borderRadius: 2 }} />
            <View style={{ width: s * 0.16, height: s * 0.44, borderWidth: 2, borderColor: color, borderRadius: 2 }} />
            <View style={{ width: s * 0.16, height: s * 0.3, borderWidth: 2, borderColor: color, borderRadius: 2 }} />
          </View>
        </View>
      );
    case "sliders":
      return (
        <View style={wrap}>
          <View style={bar(s * 0.72, 2, { top: s * 0.26 })} />
          <View style={bar(s * 0.72, 2, { bottom: s * 0.26 })} />
          <View style={{ position: "absolute", top: s * 0.18, left: s * 0.52, width: s * 0.18, height: s * 0.18, borderRadius: s * 0.09, backgroundColor: color }} />
          <View style={{ position: "absolute", bottom: s * 0.18, left: s * 0.22, width: s * 0.18, height: s * 0.18, borderRadius: s * 0.09, backgroundColor: color }} />
        </View>
      );
    case "home":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.5, height: s * 0.5, borderWidth: 2, borderColor: color, transform: [{ rotate: "45deg" }], borderBottomWidth: 0, borderRightWidth: 0, marginTop: -s * 0.2, borderTopLeftRadius: 4 }} />
          <View style={{ position: "absolute", bottom: s * 0.14, width: s * 0.56, height: s * 0.34, borderWidth: 2, borderTopWidth: 0, borderColor: color }} />
        </View>
      );
    case "briefcase":
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.78, height: s * 0.54, borderWidth: 2, borderColor: color, borderRadius: 4, marginTop: s * 0.08 }} />
          <View style={{ position: "absolute", top: s * 0.14, width: s * 0.32, height: s * 0.14, borderWidth: 2, borderBottomWidth: 0, borderColor: color, borderTopLeftRadius: 3, borderTopRightRadius: 3 }} />
        </View>
      );
    case "info":
    default:
      return (
        <View style={wrap}>
          <View style={{ width: s * 0.78, height: s * 0.78, borderRadius: s * 0.39, borderWidth: 2, borderColor: color }} />
          <View style={bar(2, s * 0.26, { top: s * 0.36 })} />
          <View style={bar(2, 2, { top: s * 0.24 })} />
        </View>
      );
  }
}

/** The three job types share one icon vocabulary across every screen. */
export function JobTypeIcon({ jobType, size = 20, color }) {
  const name = jobType === "residential" ? "home" : jobType === "commercial" ? "briefcase" : "drop";
  return <Icon name={name} size={size} color={color} />;
}

export function Logo({ size = 34 }) {
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.saffron, alignItems: "center", justifyContent: "center" }}>
      <View style={{ width: 2.6, height: size * 0.42, backgroundColor: colors.chrome, borderRadius: 2, marginTop: -size * 0.06 }} />
      <View style={{ position: "absolute", top: size * 0.34, width: size * 0.5, height: 2.2, backgroundColor: colors.chrome, borderRadius: 2 }} />
      <View
        style={{
          position: "absolute",
          bottom: size * 0.16,
          width: 0,
          height: 0,
          borderLeftWidth: size * 0.1,
          borderRightWidth: size * 0.1,
          borderTopWidth: size * 0.16,
          borderLeftColor: "transparent",
          borderRightColor: "transparent",
          borderTopColor: colors.chrome,
        }}
      />
    </View>
  );
}

export const shadow = StyleSheet.create({
  pop: {
    shadowColor: "#141619",
    shadowOpacity: 0.18,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 12 },
    elevation: 8,
  },
});
