// components/suivibaby/dashboard/ReferralCard.tsx
// Carte du parrainage : code à partager, mois réellement reçus, rien de plus
// (décisions du 20/12 : pas de paliers, pas de compte des codes saisis).

import { radius, space } from "@/constants/tokens";
import { getNeutralColors } from "@/constants/dashboardColors";
import { APP_NAME } from "@/constants/app";
import { Colors } from "@/constants/theme";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import * as Haptics from "expo-haptics";
import React, { memo, useCallback } from "react";
import {
  AccessibilityInfo,
  Clipboard,
  Share,
  StyleSheet,
  Text,
  Pressable,
  View,
} from "react-native";
import { pressedOpacity, RIPPLE_CLIP, usePressRipple } from "@/components/ui/pressFeedback";

/** Mois au plus versés à un même parrain (serveur : REFERRAL_REWARD_CAP). */
export const REFERRAL_MAX_MONTHS = 10;

/**
 * Texte de la carte selon l'état du compte (exporté pour les tests).
 * paidAccess null : état pas encore connu, texte neutre sans promesse au parrain.
 */
export function referralCardCopy(
  monthsEarned: number,
  paidAccess: boolean | null,
): { description: string; earned: string | null } {
  const months = Math.max(0, Math.floor(monthsEarned));
  const earned =
    months > 0 ? `${months} mois Premium reçu${months > 1 ? "s" : ""} grâce à vos invitations` : null;
  const offer = "Offrez 1 mois Premium à un autre parent.";
  if (paidAccess === null) return { description: offer, earned };
  if (paidAccess) {
    return { description: `${offer} Votre abonnement couvre déjà Premium : aucun mois n'est ajouté au vôtre.`, earned };
  }
  if (months >= REFERRAL_MAX_MONTHS) {
    return {
      description: `Vous avez reçu les ${REFERRAL_MAX_MONTHS} mois du programme. Vos invitations restent possibles : l'autre parent peut toujours recevoir 1 mois.`,
      earned,
    };
  }
  return {
    description: `${offer} Vous recevez aussi 1 mois quand il a ajouté son enfant (sous conditions, ${REFERRAL_MAX_MONTHS} mois au maximum).`,
    earned,
  };
}

interface ReferralCardProps {
  referralCode: string;
  /** Mois réellement versés à ce compte (jamais les codes saisis). */
  monthsEarned: number;
  /** Abonnement, essai, achat à vie ou grandfathered : rien n'est ajouté. null : inconnu. */
  paidAccess: boolean | null;
  onCopyCode: () => void;
  /** Shown only while this account has not used someone's code. */
  onEnterCode?: () => void;
  colorScheme?: "light" | "dark";
  transparent?: boolean;
}

export const ReferralCard = memo(function ReferralCard({
  referralCode,
  monthsEarned,
  paidAccess,
  onCopyCode,
  onEnterCode,
  colorScheme = "light",
  transparent = false,
}: ReferralCardProps) {
  const ripple = usePressRipple();
  const nc = getNeutralColors(colorScheme);
  const tint = Colors[colorScheme].tint;
  const copy = referralCardCopy(monthsEarned, paidAccess);

  const handleShare = useCallback(async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      await Share.share({
        message: `Je t'invite sur ${APP_NAME}, l'app de suivi de bébé. Avec mon code ${referralCode}, tu peux recevoir 1 mois Premium offert (conditions dans l'app) : https://suivibaby.com/invite/${referralCode}`,
      });
    } catch {
      // User cancelled
    }
  }, [referralCode]);

  const handleCopy = useCallback(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    Clipboard.setString(referralCode);
    AccessibilityInfo.announceForAccessibility("Code copié");
    onCopyCode();
  }, [referralCode, onCopyCode]);

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: transparent ? "transparent" : nc.backgroundCard,
          borderColor: colorScheme === "dark" ? nc.textMuted : tint + "30",
        },
      ]}
    >
      {/* Accent strip */}
      <View style={[styles.accentStrip, { backgroundColor: tint }]} />

      <View style={styles.cardContent}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <FontAwesome
            name="user-plus"
            size={14}
            color={tint}
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          />
          <Text style={[styles.headerTitle, { color: nc.textStrong }]} accessibilityRole="header">
            {"Inviter des parents"}
          </Text>
        </View>
      </View>

      {/* Description */}
      <Text style={[styles.description, { color: nc.textLight }]}>
        {copy.description}
      </Text>

      {copy.earned && (
        <Text style={[styles.earnedText, { color: nc.textStrong }]}>{copy.earned}</Text>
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
          accessibilityLabel={`Copier le code de parrainage ${referralCode}`}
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
          accessibilityRole="button"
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
    marginTop: 6,
    minHeight: 44,
    justifyContent: "center",
  },
  enterCodeText: {
    fontSize: 14,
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
  description: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 10,
  },
  earnedText: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 10,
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
