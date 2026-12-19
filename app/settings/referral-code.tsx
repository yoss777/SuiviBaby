// Saisie du code de parrainage : un compte peut utiliser le code d'un proche
// une seule fois, pour 1 mois Premium (le serveur vérifie tout).
import { getNeutralColors } from "@/constants/dashboardColors";
import { Colors } from "@/constants/theme";
import { useModal } from "@/contexts/ModalContext";
import { useColorScheme } from "@/hooks/use-color-scheme";
import {
  REFERRAL_ALREADY_USED,
  REFERRAL_CODE_MAX_LENGTH,
  formatRewardEnd,
  hasUsedReferralCode,
  isReferralCodeFormatValid,
  normalizeReferralCodeInput,
  redeemReferralCode,
  type ReferralRedeemResult,
} from "@/services/promoService";
import { isEmailNotVerifiedError, showEmailNotVerifiedAlert } from "@/utils/emailVerification";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import * as Haptics from "expo-haptics";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

type ScreenState =
  | { kind: "checking" }
  | { kind: "form" }
  | { kind: "alreadyUsed" }
  | { kind: "done"; result: ReferralRedeemResult };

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

  useEffect(() => {
    mounted.current = true;
    hasUsedReferralCode().then((used) => {
      if (!mounted.current) return;
      // null (lecture impossible) : on montre le formulaire, le serveur tranche.
      setState(used ? { kind: "alreadyUsed" } : { kind: "form" });
    });
    return () => {
      mounted.current = false;
    };
  }, []);

  const canSubmit = isReferralCodeFormatValid(code) && !submitting;

  const handleSubmit = useCallback(async () => {
    if (!isReferralCodeFormatValid(code) || submitting) {
      setError("Le code contient au moins 4 caractères (lettres, chiffres, tirets).");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const result = await redeemReferralCode(code);
      if (!mounted.current) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setState({ kind: "done", result });
    } catch (e) {
      if (!mounted.current) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      if (isEmailNotVerifiedError(e)) {
        showEmailNotVerifiedAlert(showAlert, router);
        return;
      }
      if ((e as { code?: unknown })?.code === REFERRAL_ALREADY_USED) {
        setState({ kind: "alreadyUsed" });
        return;
      }
      const message = e instanceof Error ? e.message : "";
      setError(message || "Le code n'a pas pu être vérifié. Réessayez.");
    } finally {
      if (mounted.current) setSubmitting(false);
    }
  }, [code, submitting, showAlert]);

  const cardStyle = useMemo(
    () => [styles.section, { backgroundColor: nc.backgroundCard, shadowColor: nc.shadow }],
    [nc.backgroundCard, nc.shadow],
  );

  const renderBody = () => {
    if (state.kind === "checking") {
      return (
        <View style={styles.centered} accessibilityLabel="Chargement">
          <ActivityIndicator color={tint} />
        </View>
      );
    }

    if (state.kind === "alreadyUsed") {
      return (
        <View style={cardStyle} accessibilityLiveRegion="polite">
          <View style={styles.sectionHeader}>
            <FontAwesome name="circle-check" size={20} color={nc.success} />
            <Text style={[styles.sectionTitle, { color: nc.textStrong }]} accessibilityRole="header">
              Code déjà utilisé
            </Text>
          </View>
          <Text style={[styles.sectionDescription, { color: nc.textLight }]}>
            Votre compte a déjà profité d&apos;un code de parrainage. Un seul code peut être
            utilisé par compte.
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
      const end = formatRewardEnd(state.result.expiresAt);
      return (
        <View style={cardStyle} accessibilityLiveRegion="polite">
          <View style={styles.sectionHeader}>
            <FontAwesome name="gift" size={20} color={nc.success} />
            <Text style={[styles.sectionTitle, { color: nc.textStrong }]} accessibilityRole="header">
              {state.result.rewarded ? "1 mois Premium offert" : "Code enregistré"}
            </Text>
          </View>
          <Text style={[styles.sectionDescription, { color: nc.textLight }]}>
            {state.result.rewarded
              ? end
                ? `Premium est actif jusqu'au ${end}. La personne qui vous a parrainé(e) est aussi récompensée.`
                : "Premium est actif pour un mois. La personne qui vous a parrainé(e) est aussi récompensée."
              : "Votre abonnement actuel couvre déjà Premium : il est conservé tel quel. Merci d'avoir utilisé ce code."}
          </Text>
          <TouchableOpacity
            style={[styles.submitButton, { backgroundColor: nc.todayAccent, shadowColor: nc.todayAccent }]}
            onPress={() => router.back()}
            accessibilityRole="button"
          >
            <Text style={[styles.submitButtonText, { color: nc.onTodayAccent }]}>Continuer</Text>
          </TouchableOpacity>
        </View>
      );
    }

    return (
      <View style={cardStyle}>
        <View style={styles.sectionHeader}>
          <FontAwesome name="ticket" size={20} color={nc.todayAccent} />
          <Text style={[styles.sectionTitle, { color: nc.textStrong }]} accessibilityRole="header">
            Votre code
          </Text>
        </View>
        <Text style={[styles.sectionDescription, { color: nc.textLight }]}>
          Saisissez le code reçu d&apos;un proche, par exemple SAM-AB12-CD34.
        </Text>

        <View style={styles.codeForm}>
          <View
            style={[
              styles.inputContainer,
              {
                backgroundColor: nc.backgroundPressed,
                borderColor: error ? nc.error : nc.borderLight,
              },
            ]}
          >
            <FontAwesome name="key" size={16} color={nc.textLight} />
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
            />
          </View>

          {error ? (
            <Text
              style={[styles.errorText, { color: nc.errorText }]}
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
            >
              {error}
            </Text>
          ) : null}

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
            accessibilityState={{ disabled: !canSubmit, busy: submitting }}
          >
            {submitting ? (
              <ActivityIndicator size="small" color={nc.onTodayAccent} />
            ) : (
              <>
                <FontAwesome name="gift" size={18} color={nc.onTodayAccent} />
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
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <View
              style={[styles.header, { backgroundColor: nc.backgroundCard, shadowColor: nc.shadow }]}
            >
              <FontAwesome name="gift" size={48} color={tint} />
              <Text style={[styles.title, { color: nc.textStrong }]}>Vous avez un code ?</Text>
              <Text style={[styles.subtitle, { color: nc.textLight }]}>
                Un proche vous a invité(e) ? Son code vous offre 1 mois Premium, et lui en offre
                un aussi.
              </Text>
            </View>

            {renderBody()}

            <View
              style={[
                styles.infoBox,
                { backgroundColor: nc.todayAccent + "15", borderLeftColor: nc.todayAccent },
              ]}
            >
              <FontAwesome name="circle-info" size={20} color={nc.todayAccent} />
              <Text style={[styles.infoText, { color: nc.textStrong }]}>
                Un seul code par compte, avec une adresse e-mail vérifiée. Le mois offert
                s&apos;arrête de lui-même : aucun paiement n&apos;est demandé.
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
    padding: 32,
    paddingTop: 48,
    borderBottomLeftRadius: 24,
    borderBottomRightRadius: 24,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
    marginBottom: 24,
  },
  title: { fontSize: 28, fontWeight: "700", marginTop: 16, marginBottom: 8 },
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
  codeForm: { gap: 16 },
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
  errorText: { fontSize: 14, lineHeight: 20 },
  submitButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 16,
    minHeight: 48,
    gap: 12,
    borderRadius: 12,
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
