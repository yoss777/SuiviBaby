// Rapport pour le pédiatre : écran « Préparer la visite »
// (cadrage v2, docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md §5).
// Parent : choix de la période, notes, aperçu gratuit, puis PDF à partager.
// Proche : pas de génération, un message à envoyer au parent.
import { Stack, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { DateTimePickerRow } from "@/components/ui/DateTimePickerRow";
import { PaywallPrompt } from "@/components/ui/PaywallPrompt";
import { getNeutralColors } from "@/constants/dashboardColors";
import { useAuth } from "@/contexts/AuthContext";
import { useBaby } from "@/contexts/BabyContext";
import { useModal } from "@/contexts/ModalContext";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { useChildPermissions } from "@/hooks/useChildPermissions";
import { usePediatricReport } from "@/hooks/usePediatricReport";
import {
  formatLongDate,
  MAX_PARENT_NOTES_CHARS,
  type ReportPeriodChoice,
} from "@/utils/pediatricReportAggregate";

const PERIODS: { id: ReportPeriodChoice; label: string; hint: string }[] = [
  { id: "lastMeasure", label: "Depuis la dernière mesure", hint: "30 jours au moins, 12 mois au plus" },
  { id: "last30", label: "30 derniers jours", hint: "" },
  { id: "custom", label: "Période personnalisée", hint: "12 mois au plus" },
];

export default function PediatricReportScreen() {
  const params = useLocalSearchParams<{ childId?: string }>();
  const { activeChild, children } = useBaby();
  const { user } = useAuth();
  const uid = user?.uid ?? "";
  const colorScheme = useColorScheme() ?? "light";
  const nc = getNeutralColors(colorScheme);
  const { showAlert } = useModal();

  const child = useMemo(() => {
    if (params.childId) return children.find((c) => c.id === params.childId) ?? activeChild;
    return activeChild;
  }, [params.childId, children, activeChild]);
  const childId = child?.id ?? "";
  const permissions = useChildPermissions(childId, uid);
  const isParent = permissions.role === "owner" || permissions.role === "admin";

  const [choice, setChoice] = useState<ReportPeriodChoice>("lastMeasure");
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return d;
  });
  const [customTo, setCustomTo] = useState(() => new Date());
  const [notes, setNotes] = useState("");
  const [showPaywall, setShowPaywall] = useState(false);

  // Avertissement en langage clair avant la feuille de partage.
  const confirmShare = useCallback(
    () =>
      new Promise<boolean>((resolve) =>
        showAlert(
          "Envoyer ce rapport ?",
          "Il contient des informations de santé sur votre enfant.\n\nEnvoyé par e-mail ou messagerie, il n'est pas protégé. Les copies enregistrées hors de l'application ne sont pas effacées par SuiviBaby.",
          [
            { text: "Annuler", style: "cancel", onPress: () => resolve(false) },
            { text: "Envoyer quand même", onPress: () => resolve(true) },
          ],
        ),
      ),
    [showAlert],
  );

  const report = usePediatricReport({ childId, uid, confirmShare });
  const { refreshStatus, buildPreview, generate } = report;

  useEffect(() => {
    if (childId && isParent) void refreshStatus();
  }, [childId, isParent, refreshStatus]);

  const onPreview = useCallback(async () => {
    const result = await buildPreview(choice, choice === "custom" ? { from: customFrom, to: customTo } : null, notes);
    if (result) AccessibilityInfo.announceForAccessibility("Aperçu du rapport prêt.");
  }, [buildPreview, choice, customFrom, customTo, notes]);

  const onGenerate = useCallback(async () => {
    const outcome = await generate();
    if (outcome === "paywall") setShowPaywall(true);
    if (outcome === "shared") AccessibilityInfo.announceForAccessibility("Rapport partagé.");
  }, [generate]);

  const askParent = useCallback(() => {
    void Share.share({
      message: `Peux-tu préparer le rapport pour le pédiatre de ${child?.name ?? "notre enfant"} dans SuiviBaby (Statistiques > Préparer la visite) ?`,
    });
  }, [child?.name]);

  const statusText = useMemo(() => {
    const s = report.status;
    if (!s) return null;
    if (s.isUnlimited) return "Premium : rapports illimités.";
    if (s.allowed) return "Le rapport de cet enfant vous est offert. L'aperçu est gratuit ; le rapport est compté quand vous créez le PDF.";
    return s.usedForChild
      ? "Le rapport offert pour cet enfant a déjà été utilisé."
      : "Les rapports offerts de ce compte ont déjà été utilisés.";
  }, [report.status]);

  if (!child) {
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: nc.background }]}>
        <Stack.Screen options={{ title: "Préparer la visite" }} />
        <Text style={[styles.body, { color: nc.textStrong, padding: 20 }]}>Aucun enfant sélectionné.</Text>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: nc.background }]} edges={["bottom"]}>
      <Stack.Screen options={{ title: "Préparer la visite" }} />
      {showPaywall && (
        <PaywallPrompt trigger="pdf_export_limit" variant="banner" onDismiss={() => setShowPaywall(false)} />
      )}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={[styles.title, { color: nc.textStrong }]} accessibilityRole="header">
          Rapport pour le pédiatre
        </Text>
        <Text style={[styles.body, { color: nc.textLight }]}>
          Un document de 2 à 3 pages à montrer ou envoyer au médecin : croissance, températures, médicaments, vaccins,
          alimentation, couches et sommeil, tels que vous les avez saisis.
        </Text>
        <Text style={[styles.childName, { color: nc.textStrong }]}>{child.name}</Text>

        {!isParent && permissions.role ? (
          <View style={[styles.card, { backgroundColor: nc.backgroundCard }]}>
            <Text style={[styles.body, { color: nc.textStrong }]}>
              Seul un parent peut préparer ce rapport, car il contient toutes les données de santé de l’enfant.
            </Text>
            <TouchableOpacity
              style={[styles.button, { backgroundColor: nc.todayAccent }]}
              onPress={askParent}
              accessibilityRole="button"
              accessibilityLabel="Demander au parent de préparer le rapport"
            >
              <Text style={[styles.buttonText, { color: nc.onTodayAccent }]}>Demander au parent</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Text style={[styles.section, { color: nc.textStrong }]} accessibilityRole="header">
              Période
            </Text>
            <View accessibilityRole="radiogroup">
              {PERIODS.map((p) => {
                const selected = p.id === choice;
                return (
                  <TouchableOpacity
                    key={p.id}
                    style={[styles.radio, { backgroundColor: nc.backgroundCard, borderColor: selected ? nc.todayAccent : nc.borderLight }]}
                    onPress={() => setChoice(p.id)}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${p.label}${p.hint ? `, ${p.hint}` : ""}`}
                  >
                    <View style={[styles.dot, { borderColor: nc.todayAccent }]}>
                      {selected && <View style={[styles.dotInner, { backgroundColor: nc.todayAccent }]} />}
                    </View>
                    <View style={styles.flex}>
                      <Text style={[styles.radioLabel, { color: nc.textStrong }]}>{p.label}</Text>
                      {p.hint ? <Text style={[styles.hint, { color: nc.textLight }]}>{p.hint}</Text> : null}
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
            {choice === "custom" && (
              <View style={[styles.card, { backgroundColor: nc.backgroundCard }]}>
                <DateTimePickerRow label="Du" value={customFrom} mode="date" colorScheme={colorScheme} maximumDate={customTo} onChange={setCustomFrom} />
                <DateTimePickerRow label="Au" value={customTo} mode="date" colorScheme={colorScheme} minimumDate={customFrom} maximumDate={new Date()} onChange={setCustomTo} />
              </View>
            )}

            <Text style={[styles.section, { color: nc.textStrong }]} accessibilityRole="header">
              Notes pour le médecin (facultatif)
            </Text>
            <TextInput
              style={[styles.notes, { color: nc.textStrong, backgroundColor: nc.backgroundCard, borderColor: nc.borderLight }]}
              value={notes}
              onChangeText={setNotes}
              multiline
              maxLength={MAX_PARENT_NOTES_CHARS}
              placeholder="Vos questions ou observations"
              placeholderTextColor={nc.textLight}
              accessibilityLabel="Notes pour le médecin, facultatif"
            />
            <Text style={[styles.hint, { color: nc.textLight }]}>
              {notes.length} / {MAX_PARENT_NOTES_CHARS} caractères
            </Text>

            <TouchableOpacity
              style={[styles.button, styles.secondary, { borderColor: nc.todayAccent }]}
              onPress={onPreview}
              disabled={report.loading}
              accessibilityRole="button"
              accessibilityState={{ disabled: report.loading, busy: report.loading }}
              accessibilityHint="L'aperçu est gratuit et ne compte pas votre rapport offert"
            >
              {report.loading ? (
                <ActivityIndicator color={nc.todayAccent} />
              ) : (
                <Text style={[styles.buttonText, { color: nc.todayAccent }]}>Voir l’aperçu</Text>
              )}
            </TouchableOpacity>

            {report.error ? (
              <Text style={[styles.body, { color: nc.errorText }]} accessibilityLiveRegion="polite">
                {report.error}
              </Text>
            ) : null}

            {report.preview && (
              <>
                <Text style={[styles.body, { color: nc.textLight }]} accessibilityLiveRegion="polite">
                  Du {formatLongDate(report.preview.model.header.period.from)} au{" "}
                  {formatLongDate(report.preview.model.header.period.to)}
                  {report.preview.truncated ? " (volume très important : rapport incomplet)" : ""}
                </Text>
                <View style={[styles.previewBox, { borderColor: nc.borderLight }]}>
                  <WebView
                    originWhitelist={["about:blank"]}
                    source={{ html: report.preview.html }}
                    javaScriptEnabled={false}
                    style={styles.preview}
                    accessibilityLabel="Aperçu du rapport"
                  />
                </View>
                {statusText ? <Text style={[styles.body, { color: nc.textStrong }]}>{statusText}</Text> : null}
                <TouchableOpacity
                  style={[styles.button, { backgroundColor: nc.todayAccent }]}
                  onPress={onGenerate}
                  disabled={report.generating}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: report.generating, busy: report.generating }}
                >
                  {report.generating ? (
                    <ActivityIndicator color={nc.onTodayAccent} />
                  ) : (
                    <Text style={[styles.buttonText, { color: nc.onTodayAccent }]}>Créer le PDF et le partager</Text>
                  )}
                </TouchableOpacity>
              </>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { padding: 20, gap: 12, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: "700" },
  childName: { fontSize: 18, fontWeight: "600" },
  section: { fontSize: 17, fontWeight: "600", marginTop: 8 },
  body: { fontSize: 15, lineHeight: 22 },
  hint: { fontSize: 13, lineHeight: 18 },
  card: { borderRadius: 12, padding: 14, gap: 10 },
  radio: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, borderWidth: 2, marginBottom: 8 },
  radioLabel: { fontSize: 16, fontWeight: "500" },
  dot: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  dotInner: { width: 12, height: 12, borderRadius: 6 },
  notes: { minHeight: 96, borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 15, textAlignVertical: "top" },
  button: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  secondary: { borderWidth: 2 },
  buttonText: { fontSize: 16, fontWeight: "600" },
  previewBox: { height: 520, borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  preview: { flex: 1, backgroundColor: "#fff" },
});
