// components/suivibaby/voice/VoiceConfirmList.tsx
// Contenu de la fenêtre « Confirmer les ajouts » : un sous-titre, un éventuel
// avertissement, puis une cellule par événement détecté, au dessin du journal.
import { EventSummaryCell } from "@/components/suivibaby/events/EventSummaryCell";
import { getBackgroundTint, getNeutralColors } from "@/constants/dashboardColors";
import { space, typography } from "@/constants/tokens";
import { useReduceMotion } from "@/hooks/useReduceMotion";
import {
  summaryAccessibilityLabel,
  voiceSummarySubtitle,
  type VoiceEventSummary,
} from "@/utils/voiceSummary";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import React, { type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import Animated, { FadeInDown } from "react-native-reanimated";

interface VoiceConfirmListProps {
  items: VoiceEventSummary[];
  notice?: string;
  colorScheme: "light" | "dark";
  /** Détail affiché à la place de celui du résumé (choix couche en direct). */
  detailsFor?: (item: VoiceEventSummary) => string | undefined;
  /** Choix à placer dans la cellule (Pipi / Popo, Avec couche…). */
  renderChoices?: (item: VoiceEventSummary) => ReactNode;
}

export function VoiceConfirmList({
  items,
  notice,
  colorScheme,
  detailsFor,
  renderChoices,
}: VoiceConfirmListProps) {
  const nc = getNeutralColors(colorScheme);
  const reduceMotion = useReduceMotion();

  return (
    <View style={styles.container}>
      <Text
        style={[styles.subtitle, { color: nc.textLight }]}
        maxFontSizeMultiplier={2}
      >
        {voiceSummarySubtitle(items.length)}
      </Text>

      {!!notice && (
        <View
          style={[styles.notice, { backgroundColor: getBackgroundTint(nc.warning, 0.12) }]}
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          accessibilityLabel={notice}
        >
          <FontAwesome name="circle-info" size={14} color={nc.warningText} />
          <Text style={[styles.noticeText, { color: nc.textNormal }]} maxFontSizeMultiplier={2}>
            {notice}
          </Text>
        </View>
      )}

      <View style={styles.list}>
        {items.map((item, index) => {
          const details = detailsFor ? detailsFor(item) : item.details;
          return (
            <Animated.View
              key={item.key}
              entering={reduceMotion ? undefined : FadeInDown.duration(200).delay(index * 40)}
            >
              <EventSummaryCell
                type={item.type}
                title={item.title}
                timeLabel={item.timeLabel}
                details={details}
                target={item.target}
                warning={item.warning}
                badge={item.action === "add" ? undefined : item.action}
                colorScheme={colorScheme}
                accessibilityLabel={summaryAccessibilityLabel(item, details)}
              >
                {renderChoices?.(item)}
              </EventSummaryCell>
            </Animated.View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: space.sm,
  },
  subtitle: {
    ...typography.footnote,
    textAlign: "center",
  },
  notice: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    borderRadius: 10,
    paddingHorizontal: space.sm,
    paddingVertical: space.xs,
  },
  noticeText: {
    ...typography.caption,
    flexShrink: 1,
  },
  list: {
    gap: space.xs,
  },
});
