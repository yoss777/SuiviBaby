// components/suivibaby/events/EventSummaryCell.tsx
// Cellule d'événement non interactive, au dessin des cartes du journal
// (RecentEventsList : carte bordée, icône EVENT_CONFIG, titre 15/700, détail
// « · »), avec l'heure à droite. Utilisée par la fenêtre de confirmation
// vocale ; `children` accueille des choix (Pipi / Popo, Avec couche…).
import { EventIcon } from "@/components/suivibaby/events/EventIcon";
import { getBackgroundTint, getNeutralColors, neutralColors } from "@/constants/dashboardColors";
import { EVENT_CONFIG, type EventConfigItem } from "@/constants/dashboardConfig";
import { flatInDark } from "@/constants/theme";
import { radius, space, typography } from "@/constants/tokens";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import React, { type ReactNode } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";

const FALLBACK_CONFIG: EventConfigItem = {
  label: "Événement",
  short: "Événement",
  icon: { lib: "fa6", name: "note-sticky" },
  color: neutralColors.textLight,
};

export type EventCellBadge = "modify" | "delete";

const BADGE_TEXT: Record<EventCellBadge, string> = {
  modify: "Modifier",
  delete: "Supprimer",
};

interface EventSummaryCellProps {
  type: string;
  title: string;
  timeLabel?: string;
  details?: string;
  /** Ligne au-dessus du détail : cible d'une modification / suppression. */
  target?: string;
  warning?: string;
  badge?: EventCellBadge;
  colorScheme: "light" | "dark";
  accessibilityLabel: string;
  children?: ReactNode;
}

export function EventSummaryCell({
  type,
  title,
  timeLabel,
  details,
  target,
  warning,
  badge,
  colorScheme,
  accessibilityLabel,
  children,
}: EventSummaryCellProps) {
  const nc = getNeutralColors(colorScheme);
  const config = EVENT_CONFIG[type] ?? FALLBACK_CONFIG;
  const { fontScale } = useWindowDimensions();
  // Texte agrandi : l'heure passe sous le titre au lieu de l'écraser.
  const timeBelow = fontScale > 1.3;
  const badgeColor = badge === "delete" ? nc.destructive : nc.todayAccent;
  // Texte du badge ≥ 4.5:1 sur sa teinte, en clair comme en sombre.
  const badgeTextColor =
    badge === "delete" ? nc.errorText : colorScheme === "dark" ? nc.textStrong : nc.todayAccent;

  const time = !!timeLabel && (
    <Text
      style={[styles.time, { color: nc.textLight }, timeBelow && styles.timeBelow]}
      maxFontSizeMultiplier={2}
    >
      {timeLabel}
    </Text>
  );

  return (
    <View
      style={[
        styles.card,
        flatInDark(colorScheme),
        { borderColor: nc.borderLightAlpha, backgroundColor: nc.backgroundCard },
      ]}
    >
      {/* Le résumé est lu d'un seul tenant ; les choix éventuels (children)
          restent des éléments séparés, atteignables au lecteur d'écran. */}
      <View accessible accessibilityLabel={accessibilityLabel}>
        <View style={styles.titleRow}>
          <View style={styles.titleGroup}>
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <EventIcon config={config} size={16} />
            </View>
            {!!badge && (
              <View style={[styles.badge, { backgroundColor: getBackgroundTint(badgeColor, 0.12) }]}>
                <Text style={[styles.badgeText, { color: badgeTextColor }]} maxFontSizeMultiplier={2}>
                  {BADGE_TEXT[badge]}
                </Text>
              </View>
            )}
            <Text style={[styles.title, { color: nc.textStrong }]} maxFontSizeMultiplier={2}>
              {title}
            </Text>
          </View>
          {!timeBelow && time}
        </View>
        {timeBelow && time}
        {!!target && (
          <Text style={[styles.details, { color: nc.textNormal }]} maxFontSizeMultiplier={2}>
            {target}
          </Text>
        )}
        {!!details && (
          <Text style={[styles.details, { color: nc.textNormal }]} maxFontSizeMultiplier={2}>
            {details}
          </Text>
        )}
        {!!warning && (
          <View style={styles.warningRow}>
            <View importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
              <FontAwesome name="triangle-exclamation" size={12} color={nc.warningText} />
            </View>
            <Text style={[styles.warningText, { color: nc.textNormal }]} maxFontSizeMultiplier={2}>
              {warning}
            </Text>
          </View>
        )}
      </View>
      {children ? <View style={styles.children}>{children}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 14,
    padding: space.sm,
    borderWidth: 1,
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  titleGroup: {
    flex: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: space.xs,
  },
  title: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "700",
  },
  time: {
    ...typography.caption,
    fontVariant: ["tabular-nums"],
  },
  timeBelow: {
    marginTop: space.xxs,
  },
  badge: {
    borderRadius: radius.pill,
    paddingHorizontal: space.xs,
    paddingVertical: 2,
  },
  badgeText: {
    ...typography.caption,
    fontWeight: "700",
  },
  details: {
    ...typography.footnote,
    marginTop: space.xxs,
  },
  warningRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xxs + 2,
    marginTop: space.xs,
  },
  warningText: {
    ...typography.caption,
    flexShrink: 1,
  },
  children: {
    marginTop: space.sm,
    gap: space.xs,
  },
});
