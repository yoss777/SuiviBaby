// components/suivibaby/dashboard/ReferralCard.tsx
// Referral program card with share functionality

import { radius, space } from "@/constants/tokens";
import { getNeutralColors } from "@/constants/dashboardColors";
import { APP_NAME } from "@/constants/app";
import { Colors } from "@/constants/theme";
import { REFERRAL_TIERS, getReferralTier } from "@/types/promo";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import * as Haptics from "expo-haptics";
import React, { memo, useCallback } from "react";
import {
  Clipboard,
  Share,
  StyleSheet,
  Text,
  Pressable,
  View,
} from "react-native";
import { pressedOpacity, RIPPLE_CLIP, usePressRipple } from "@/components/ui/pressFeedback";

interface ReferralCardProps {
  referralCode: string;
  referralCount: number;
  onCopyCode: () => void;
  /** Shown only while this account has not used someone's code. */
  onEnterCode?: () => void;
  colorScheme?: "light" | "dark";
  transparent?: boolean;
}

export const ReferralCard = memo(function ReferralCard({
  referralCode,
  referralCount,
  onCopyCode,
  onEnterCode,
  colorScheme = "light",
  transparent = false,
}: ReferralCardProps) {
  const ripple = usePressRipple();
  const nc = getNeutralColors(colorScheme);
  const tint = Colors[colorScheme].tint;
  const currentTier = getReferralTier(referralCount);

  const handleShare = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await Share.share({
        message: `Rejoins-moi sur ${APP_NAME} pour suivre le développement de ton bébé ! Utilise mon code ${referralCode} pour obtenir 1 mois Premium offert. https://suivibaby.com/invite/${referralCode}`,
      });
    } catch {
      // User cancelled
    }
  }, [referralCode]);

  const handleCopy = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Clipboard.setString(referralCode);
    onCopyCode();
  }, [referralCode, onCopyCode]);

  // Find next tier
  const nextTier = REFERRAL_TIERS.find((t) => referralCount < t.minReferrals);

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: transparent ? "transparent" : nc.backgroundCard,
          borderColor: colorScheme === "dark" ? nc.textMuted : tint + "30",
        },
      ]}
      accessibilityRole="summary"
      accessibilityLabel={`Programme parrainage : ${referralCount} parrainage${referralCount > 1 ? "s" : ""}`}
      accessibilityHint="Partagez votre code pour gagner des récompenses"
    >
      {/* Accent strip */}
      <View style={[styles.accentStrip, { backgroundColor: tint }]} />

      <View style={styles.cardContent}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <FontAwesome name="user-plus" size={14} color={tint} />
          <Text style={[styles.headerTitle, { color: nc.textStrong }]}>
            {"Inviter des parents"}
          </Text>
        </View>
        {currentTier && (
          <View style={[styles.tierBadge, { backgroundColor: tint + "15" }]}>
            <FontAwesome
              name={
                REFERRAL_TIERS.find((t) => t.tier === currentTier)?.icon ??
                "medal"
              }
              size={10}
              color={tint}
            />
            <Text style={[styles.tierText, { color: tint }]}>
              {REFERRAL_TIERS.find((t) => t.tier === currentTier)?.label}
            </Text>
          </View>
        )}
      </View>

      {/* Description */}
      <Text style={[styles.description, { color: nc.textLight }]}>
        {"Partagez votre code et gagnez 1 mois Premium par parrainage"}
      </Text>

      {/* Progress to next tier */}
      {nextTier && (
        <View style={styles.progressRow}>
          <View
            style={[styles.progressBg, { backgroundColor: nc.borderLight }]}
          >
            <View
              style={[
                styles.progressFill,
                {
                  backgroundColor: tint,
                  width: `${Math.min(100, Math.round((referralCount / nextTier.minReferrals) * 100))}%`,
                },
              ]}
            />
          </View>
          <Text style={[styles.progressText, { color: nc.textLight }]}>
            {referralCount}/{nextTier.minReferrals} {nextTier.label}
          </Text>
        </View>
      )}

      {/* Code + actions */}
      <View style={styles.actions}>
        <Pressable
          android_ripple={ripple}
          style={({ pressed }) => [
            styles.codeBtn, { backgroundColor: nc.borderLight + "50" },
            pressedOpacity(pressed),
          ]}
          onPress={handleCopy}
          accessibilityRole="button"
          accessibilityLabel={`Code parrainage : ${referralCode}. Appuyez pour copier`}
          accessibilityHint="Copie le code dans le presse-papier"
          accessibilityState={{ disabled: false }}
        >
          <FontAwesome name="copy" size={12} color={nc.textMuted} />
          <Text style={[styles.codeText, { color: nc.textStrong }]}>
            {referralCode}
          </Text>
        </Pressable>

        <Pressable
          android_ripple={ripple}
          style={({ pressed }) => [
            styles.shareBtn, { backgroundColor: tint },
            pressedOpacity(pressed),
          ]}
          onPress={handleShare}
          accessibilityRole="button"
          accessibilityLabel="Partager le code de parrainage"
          accessibilityHint="Ouvre le menu de partage"
          accessibilityState={{ disabled: false }}
        >
          <FontAwesome name="share-nodes" size={12} color={Colors[colorScheme].onTint} />
          <Text style={[styles.shareText, { color: Colors[colorScheme].onTint }]}>
            {"Partager"}
          </Text>
        </Pressable>
      </View>

      {onEnterCode && (
        <Pressable
          style={({ pressed }) => [styles.enterCodeLink, pressedOpacity(pressed)]}
          onPress={onEnterCode}
          hitSlop={8}
          accessibilityRole="link"
          accessibilityLabel="Vous avez reçu un code ? Saisir un code de parrainage"
        >
          <Text style={[styles.enterCodeText, { color: tint }]}>
            {"Vous avez reçu un code ? Saisissez-le"}
          </Text>
        </Pressable>
      )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  enterCodeLink: {
    marginTop: 10,
    minHeight: 32,
    justifyContent: "center",
  },
  enterCodeText: {
    fontSize: 13,
    fontWeight: "600",
    textDecorationLine: "underline",
  },
  card: {
    borderRadius: radius.md,
    borderWidth: 1,
    overflow: "hidden",
    flexDirection: "row",
  },
  accentStrip: {
    width: 4,
  },
  cardContent: {
    flex: 1,
    padding: 14,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
  },
  headerTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  tierBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xxs,
    paddingHorizontal: space.xs,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  tierText: {
    fontSize: 12,
    fontWeight: "700",
  },
  description: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 10,
  },
  progressRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    marginBottom: space.sm,
  },
  progressBg: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 2,
  },
  progressText: {
    fontSize: 12,
    fontWeight: "500",
    minWidth: 80,
  },
  actions: {
    flexDirection: "row",
    gap: space.xs,
  },
  codeBtn: {
    ...RIPPLE_CLIP,
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 44,
    paddingVertical: 10,
    borderRadius: 10,
  },
  codeText: {
    fontSize: 12,
    fontWeight: "700",
    fontFamily: "monospace",
    letterSpacing: 1,
  },
  shareBtn: {
    ...RIPPLE_CLIP,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: space.md,
    paddingVertical: 10,
    borderRadius: 10,
  },
  shareText: {
    fontSize: 12,
    fontWeight: "600",
  },
});
