// Saisie du code de parrainage : un compte peut utiliser le code d'un proche
// une seule fois, pour 1 mois Premium (le serveur vérifie tout).
import { getNeutralColors } from "@/constants/dashboardColors";
import { Colors } from "@/constants/theme";
import { useModal } from "@/contexts/ModalContext";
import { useColorScheme } from "@/hooks/use-color-scheme";
import {
  REFERRAL_CODE_MAX_LENGTH,
  REFERRAL_CODE_MIN_LENGTH,
  formatPlannedAt,
  formatRewardEnd,
  hasUsedReferralCode,
  isReferralAlreadyUsedError,
  isReferralCodeFormatValid,
  normalizeReferralCodeInput,
  redeemReferralCode,
  type ReferralRedeemResult,
} from "@/services/promoService";
import { announceError } from "@/utils/a11yAnnounce";
import { isEmailNotVerifiedError, showEmailNotVerifiedAlert } from "@/utils/emailVerification";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import * as Haptics from "expo-haptics";
import { Stack, router, useLocalSearchParams } from "expo-router";
import React, { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  findNodeHandle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type ScreenState =
  | { kind: "checking" }
  | { kind: "form" }
  | { kind: "alreadyUsed" }
  | { kind: "done"; result: ReferralRedeemResult };

const FORMAT_HINT = `Le code doit contenir au moins ${REFERRAL_CODE_MIN_LENGTH} caractères (lettres, chiffres, tirets).`;

// Icônes décoratives : jamais lues par les lecteurs d'écran.
const hiddenIcon = {
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

// Retour haptique facultatif : un échec ne doit rien interrompre.
function notify(type: Haptics.NotificationFeedbackType) {
  Promise.resolve(Haptics.notificationAsync(type)).catch(() => {});
}

export default function ReferralCodeScreen() {
  const colorScheme = useColorScheme() ?? "light";
  const nc = getNeutralColors(colorScheme);
  const tint = Colors[colorScheme].tint;
  const { showAlert } = useModal();
  const params = useLocalSearchParams<{ code?: string }>();

  const [code, setCode] = useState(() =>
    normalizeReferralCodeInput(typeof params.code === "string" ? params.code : ""),
  );
  const [state, setState] = useState<ScreenState>({ kind: "checking" });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  // Verrou synchrone : deux appuis rapprochés (bouton, touche « OK ») ne
  // lancent qu'un appel ; sinon le second répondrait « déjà utilisé ».
  const inFlight = useRef(false);
  const resultTitleRef = useRef<React.ComponentRef<typeof Text>>(null);

  useEffect(() => {
    mounted.current = true;
    hasUsedReferralCode().then((used) => {
      if (!mounted.current) return;
      // null (lecture impossible) : on montre le formulaire, le serveur tranche.
      // Ne remplace que l'état de chargement (jamais un résultat déjà affiché).
      setState((prev) =>
        prev.kind === "checking" ? (used ? { kind: "alreadyUsed" } : { kind: "form" }) : prev,
      );
    });
    return () => {
      mounted.current = false;
    };
  }, []);

  // Le focus du lecteur d'écran suit la carte qui remplace le formulaire.
  useEffect(() => {
    if (state.kind !== "done" && state.kind !== "alreadyUsed") return;
    const node = findNodeHandle(resultTitleRef.current);
    if (node) AccessibilityInfo.setAccessibilityFocus(node);
  }, [state.kind]);

  const formatValid = isReferralCodeFormatValid(code);
  const canSubmit = formatValid && !submitting;

  const handleSubmit = async () => {
    if (inFlight.current) return;
    if (!formatValid) {
      setError(FORMAT_HINT);
      announceError(FORMAT_HINT);
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const result = await redeemReferralCode(code);
      if (!mounted.current) return;
      notify(Haptics.NotificationFeedbackType.Success);
      setState({ kind: "done", result });
    } catch (e) {
      if (!mounted.current) return;
      notify(Haptics.NotificationFeedbackType.Error);
      if (isEmailNotVerifiedError(e)) {
        showEmailNotVerifiedAlert(showAlert, router);
        return;
      }
      if (isReferralAlreadyUsedError(e)) {
        setState({ kind: "alreadyUsed" });
        return;
      }
      // Le service ne lève que des messages français prévus pour l'écran.
      const message =
        e instanceof Error && e.message ? e.message : "Le code n'a pas pu être vérifié. Réessayez.";
      setError(message);
      announceError(message);
    } finally {
      inFlight.current = false;
      if (mounted.current) setSubmitting(false);
    }
  };

  const cardStyle = [styles.section, { backgroundColor: nc.backgroundCard, shadowColor: nc.shadow }];

  const renderBody = () => {
    if (state.kind === "checking") {
      return (
        <View
          style={styles.centered}
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Chargement"
          accessibilityState={{ busy: true }}
        >
          <ActivityIndicator color={tint} />
        </View>
      );
    }

    if (state.kind === "alreadyUsed") {
      return (
        <View style={cardStyle}>
          <View style={styles.sectionHeader}>
            <FontAwesome name="circle-check" size={20} color={nc.success} {...hiddenIcon} />
            <Text
              ref={resultTitleRef}
              style={[styles.sectionTitle, { color: nc.textStrong }]}
              accessibilityRole="header"
            >
              Code déjà utilisé
            </Text>
          </View>
          <Text style={[styles.sectionDescription, { color: nc.textLight }]}>
            Votre compte a déjà utilisé un code de parrainage : un seul code par compte. Si vous
            venez de le saisir, votre mois Premium est actif ou prévu.
          </Text>
          <TouchableOpacity
            style={[styles.secondaryButton, { borderColor: tint }]}
            onPress={() => router.back()}
            accessibilityRole="button"
          >
            <Text style={[styles.secondaryButtonText, { color: tint }]}>Retour</Text>
          </TouchableOpacity>
        </View>
      );
    }

    if (state.kind === "done") {
      const { outcome } = state.result;
      const end = formatRewardEnd(state.result.expiresAt);
      const planned = formatPlannedAt(state.result.plannedAt);
      const noChild = outcome === "pending" && state.result.reason === "no-child";
      const title =
        outcome === "rewarded" ? "1 mois Premium offert" : outcome === "pending" ? "Code accepté" : "Code enregistré";
      const body =
        outcome === "rewarded"
          ? end
            ? `Premium est actif jusqu'au ${end}.`
            : "Premium est actif pour un mois."
          : noChild
            ? `Ajoutez votre enfant dans l'application (ou acceptez l'invitation de l'autre parent) : votre mois Premium sera versé ensuite${planned ? `, au plus tôt le ${planned}` : ""}. Sans enfant ajouté dans les 90 jours, le code ne donne pas de mois.`
            : outcome === "pending"
              ? `${planned ? `Votre mois Premium est prévu à partir du ${planned}.` : "Votre mois Premium est prévu prochainement."} Le début peut être décalé de quelques heures. Vous n'avez rien à faire.`
              : outcome === "refused"
                ? "Ce code vient d'une personne qui suit le même enfant que vous : il ne donne pas de mois Premium."
                : "Votre abonnement actuel couvre déjà Premium : il est conservé tel quel. Merci d'avoir utilisé ce code.";
      return (
        <View style={cardStyle}>
          <View style={styles.sectionHeader}>
            <FontAwesome name="gift" size={20} color={nc.success} {...hiddenIcon} />
            <Text
              ref={resultTitleRef}
              style={[styles.sectionTitle, { color: nc.textStrong }]}
              accessibilityRole="header"
            >
              {title}
            </Text>
          </View>
          <Text style={[styles.sectionDescription, { color: nc.textLight }]}>
            {body}
          </Text>
          <TouchableOpacity
            style={[styles.submitButton, { backgroundColor: nc.todayAccent, shadowColor: nc.todayAccent }]}
            onPress={() => router.back()}
            accessibilityRole="button"
          >
            <Text style={[styles.submitButtonText, { color: nc.onTodayAccent }]}>Terminer</Text>
          </TouchableOpacity>
        </View>
      );
    }

    return (
      <View style={cardStyle}>
        <View style={styles.sectionHeader}>
          <FontAwesome name="ticket" size={20} color={nc.todayAccent} {...hiddenIcon} />
          <Text style={[styles.sectionTitle, { color: nc.textStrong }]} accessibilityRole="header">
            Votre code
          </Text>
        </View>
        <Text style={[styles.sectionDescription, { color: nc.textLight }]}>
          Saisissez le code reçu d&apos;un proche, par exemple SAM-AB12-CD34.
        </Text>

        <View style={styles.codeForm}>
          <Text style={[styles.fieldLabel, { color: nc.textStrong }]} nativeID="referralCodeLabel">
            Code de parrainage
          </Text>
          <View
            style={[
              styles.inputContainer,
              {
                backgroundColor: nc.backgroundPressed,
                borderColor: error ? nc.errorText : nc.textLight,
              },
            ]}
          >
            <FontAwesome name="key" size={16} color={nc.textLight} {...hiddenIcon} />
            <TextInput
              style={[styles.input, { color: nc.textStrong }]}
              placeholder="SAM-XXXX-XXXX"
              placeholderTextColor={nc.textLight}
              value={code}
              onChangeText={(text) => {
                setCode(normalizeReferralCodeInput(text));
                if (error) setError(null);
              }}
              autoCapitalize="characters"
              autoCorrect={false}
              autoComplete="off"
              maxLength={REFERRAL_CODE_MAX_LENGTH}
              editable={!submitting}
              returnKeyType="done"
              onSubmitEditing={handleSubmit}
              accessibilityLabel="Code de parrainage"
              accessibilityLabelledBy="referralCodeLabel"
            />
          </View>

          {/* Toujours montée : TalkBack lit la zone live quand le texte change. */}
          <View accessibilityLiveRegion="assertive">
            {error ? (
              <View style={styles.errorRow}>
                <FontAwesome name="circle-exclamation" size={14} color={nc.errorText} {...hiddenIcon} />
                <Text style={[styles.errorText, { color: nc.errorText }]}>{error}</Text>
              </View>
            ) : null}
          </View>

          <TouchableOpacity
            style={[
              styles.submitButton,
              { backgroundColor: nc.todayAccent, shadowColor: nc.todayAccent },
              !canSubmit && styles.buttonDisabled,
            ]}
            onPress={handleSubmit}
            disabled={!canSubmit}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Valider le code de parrainage"
            accessibilityHint={formatValid ? undefined : FORMAT_HINT}
            accessibilityState={{ disabled: !canSubmit, busy: submitting }}
          >
            {submitting ? (
              <ActivityIndicator size="small" color={nc.onTodayAccent} />
            ) : (
              <>
                <FontAwesome name="gift" size={18} color={nc.onTodayAccent} {...hiddenIcon} />
                <Text style={[styles.submitButtonText, { color: nc.onTodayAccent }]}>
                  Valider le code
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.screen, { backgroundColor: nc.background }]}>
      <Stack.Screen options={{ title: "Code de parrainage", headerBackTitle: "Retour" }} />
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <SafeAreaView style={styles.screen} edges={["bottom"]}>
          <ScrollView
            style={styles.screen}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[styles.header, { backgroundColor: nc.backgroundCard, shadowColor: nc.shadow }]}
            >
              <FontAwesome name="gift" size={40} color={tint} {...hiddenIcon} />
              <Text style={[styles.title, { color: nc.textStrong }]} accessibilityRole="header">
                Vous avez un code ?
              </Text>
              <Text style={[styles.subtitle, { color: nc.textLight }]}>
                Un proche vous a envoyé son code ? Il vous offre 1 mois Premium.
              </Text>
            </View>

            {renderBody()}

            <View
              style={[
                styles.infoBox,
                { backgroundColor: nc.todayAccent + "15", borderLeftColor: nc.todayAccent },
              ]}
            >
              <FontAwesome name="circle-info" size={20} color={nc.todayAccent} {...hiddenIcon} />
              <Text style={[styles.infoText, { color: nc.textStrong }]}>
                Un seul code par compte, avec une adresse e-mail vérifiée. Le mois est versé une
                fois votre compte âgé de 24 heures et votre enfant ajouté (comme parent), et
                s&apos;arrête de lui-même : aucun paiement n&apos;est demandé. Le code d&apos;une
                personne qui suit déjà le même enfant que vous (autre parent, proche, nounou) ne
                donne pas de mois.
              </Text>
            </View>
          </ScrollView>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  scrollContent: { paddingBottom: 24 },
  centered: { paddingVertical: 48, alignItems: "center" },
  header: {
    alignItems: "center",
    padding: 24,
    paddingTop: 32,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
    marginBottom: 24,
  },
  title: { fontSize: 26, fontWeight: "700", marginTop: 12, marginBottom: 8 },
  subtitle: { fontSize: 15, textAlign: "center", paddingHorizontal: 16, lineHeight: 22 },
  section: {
    marginHorizontal: 20,
    marginBottom: 24,
    borderRadius: 16,
    padding: 20,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
  },
  sectionHeader: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 8 },
  sectionTitle: { fontSize: 20, fontWeight: "700", flexShrink: 1 },
  sectionDescription: { fontSize: 14, lineHeight: 20, marginBottom: 20 },
  codeForm: { gap: 12 },
  fieldLabel: { fontSize: 14, fontWeight: "600" },
  inputContainer: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    minHeight: 48,
    borderWidth: 1,
    gap: 12,
  },
  input: { flex: 1, fontSize: 18, fontWeight: "700", letterSpacing: 2 },
  errorRow: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  errorText: { flex: 1, fontSize: 14, lineHeight: 20 },
  submitButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 16,
    minHeight: 48,
    gap: 12,
    borderRadius: 12,
    marginTop: 4,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 5,
  },
  submitButtonText: { fontSize: 18, fontWeight: "600" },
  secondaryButton: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: 48,
    borderRadius: 12,
    borderWidth: 1,
  },
  secondaryButtonText: { fontSize: 16, fontWeight: "600" },
  buttonDisabled: { opacity: 0.5 },
  infoBox: {
    flexDirection: "row",
    padding: 16,
    marginHorizontal: 20,
    marginBottom: 32,
    borderRadius: 12,
    gap: 12,
    borderLeftWidth: 4,
  },
  infoText: { flex: 1, fontSize: 14, lineHeight: 20 },
});
