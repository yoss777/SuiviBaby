// Rapport pour le pédiatre : écran « Préparer la visite »
// (cadrage v2, docs/strategie/RAPPORT_PEDIATRE_CADRAGE.md §5).
// Parent : choix de la période, notes, aperçu gratuit, puis PDF à partager.
// Proche : pas de génération, un message à envoyer au parent.
import { Stack, useLocalSearchParams } from "expo-router";
import { type ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  findNodeHandle,
  Keyboard,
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
import { useExams } from "@/hooks/useExams";
import { usePediatricReport } from "@/hooks/usePediatricReport";
import { lastExamDoneAt } from "@/utils/examSchedule";
import { deName } from "@/utils/frenchElision";
import {
  clampReportPeriod,
  defaultReportPeriod,
  formatLongDate,
  MAX_PARENT_NOTES_CHARS,
  periodSinceExam,
  type ReportPeriodChoice,
} from "@/utils/pediatricReportAggregate";

const range = (from: Date, to: Date) => `du ${formatLongDate(from)} au ${formatLongDate(to)}`;

export default function PediatricReportScreen() {
  const params = useLocalSearchParams<{ childId?: string | string[] }>();
  const paramChildId = Array.isArray(params.childId) ? params.childId[0] : params.childId;
  const { activeChild, children } = useBaby();
  const { user } = useAuth();
  const uid = user?.uid ?? "";
  const colorScheme = useColorScheme() ?? "light";
  const nc = getNeutralColors(colorScheme);
  const { showAlert } = useModal();

  // Enfant demandé par la route ; jamais de repli silencieux sur un autre enfant.
  const child = paramChildId ? children.find((c) => c.id === paramChildId) ?? null : activeChild;
  const childId = child?.id ?? "";
  const permissions = useChildPermissions(childId, uid);
  const permissionsLoading = Boolean(childId) && permissions.loading;
  const isParent = permissions.role === "owner" || permissions.role === "admin";

  // Dernier examen noté : période par défaut « depuis le dernier examen » (E3).
  const { schedule: examSchedule } = useExams(childId, child?.birthDate);
  const lastExam = useMemo(() => lastExamDoneAt(examSchedule, new Date()), [examSchedule]);
  // Choix lié à l'enfant : un autre enfant repart du choix par défaut.
  const [choiceEntry, setChoiceEntry] = useState<{ childId: string; choice: ReportPeriodChoice } | null>(null);
  const setChoice = useCallback((c: ReportPeriodChoice) => setChoiceEntry({ childId, choice: c }), [childId]);
  const picked = choiceEntry && choiceEntry.childId === childId ? choiceEntry.choice : null;
  // « Depuis le dernier examen » sans examen noté (date retirée ailleurs) : le
  // choix affiché et la période calculée reviennent ensemble au défaut.
  const choiceState = picked === "lastExam" && !lastExam ? null : picked;
  const choice: ReportPeriodChoice = choiceState ?? (lastExam ? "lastExam" : "lastMeasure");
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 29);
    return d;
  });
  const [customTo, setCustomTo] = useState(() => new Date());
  const [notes, setNotes] = useState("");
  const [showPaywall, setShowPaywall] = useState(false);
  const [screenReader, setScreenReader] = useState(false);
  const periodTextRef = useRef<ComponentRef<typeof Text>>(null);

  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isScreenReaderEnabled().then((on) => alive && setScreenReader(on));
    const sub = AccessibilityInfo.addEventListener("screenReaderChanged", setScreenReader);
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);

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
  const { refreshStatus, buildPreview, generate, invalidate, error, notice, busy } = report;

  useEffect(() => {
    if (childId && isParent) void refreshStatus();
  }, [childId, isParent, refreshStatus]);

  // Tout réglage modifié après l'aperçu l'invalide : le PDF suit toujours l'aperçu affiché.
  useEffect(() => {
    invalidate();
  }, [choice, customFrom, customTo, notes, invalidate]);

  // Erreurs et informations annoncées aussi sur iOS (les live regions ne valent que sur Android).
  useEffect(() => {
    if (error) AccessibilityInfo.announceForAccessibility(error);
  }, [error]);
  useEffect(() => {
    if (notice) AccessibilityInfo.announceForAccessibility(notice);
  }, [notice]);

  const periods = useMemo(() => {
    const now = new Date();
    const last30 = defaultReportPeriod([], now);
    const custom = clampReportPeriod(customFrom, customTo, now);
    const sinceExam = lastExam ? periodSinceExam(lastExam, now) : null;
    return [
      ...(sinceExam
        ? [{ id: "lastExam" as const, label: "Depuis le dernier examen", hint: range(sinceExam.from, sinceExam.to) }]
        : []),
      { id: "lastMeasure" as const, label: "Depuis la dernière mesure", hint: "30 jours au moins, 12 mois au plus" },
      { id: "last30" as const, label: "30 derniers jours", hint: range(last30.from, last30.to) },
      { id: "custom" as const, label: "Période personnalisée", hint: range(custom.from, custom.to) },
    ];
  }, [customFrom, customTo, lastExam]);

  const onPreview = useCallback(async () => {
    Keyboard.dismiss();
    const result = await buildPreview(choice, choice === "custom" ? { from: customFrom, to: customTo } : null, notes, lastExam);
    if (result) {
      AccessibilityInfo.announceForAccessibility("Aperçu du rapport prêt.");
      requestAnimationFrame(() => {
        const tag = periodTextRef.current ? findNodeHandle(periodTextRef.current) : null;
        if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
      });
    }
  }, [buildPreview, choice, customFrom, customTo, notes, lastExam]);

  const onGenerate = useCallback(async () => {
    if (busy) return;
    AccessibilityInfo.announceForAccessibility("Création du PDF en cours.");
    const outcome = await generate();
    if (outcome === "paywall") setShowPaywall(true);
    if (outcome === "shared") AccessibilityInfo.announceForAccessibility("Rapport partagé.");
  }, [generate, busy]);

  const askParent = useCallback(() => {
    void Share.share({
      message: `Peux-tu préparer le rapport pour le pédiatre ${child?.name ? deName(child.name) : "de notre enfant"} dans SuiviBaby (Statistiques, Préparer la visite) ?`,
    });
  }, [child?.name]);

  const statusText = useMemo(() => {
    if (report.statusError) return "Impossible de vérifier votre rapport offert pour le moment. Vous pourrez quand même créer le PDF si votre accès le permet.";
    const s = report.status;
    if (!s) return null;
    if (s.isUnlimited) return "Premium : rapports illimités.";
    if (s.allowed) {
      return "Le rapport de cet enfant vous est offert. L'aperçu est gratuit ; le rapport est compté quand vous créez le PDF. Vous pourrez ensuite le recréer 3 fois en 7 jours (période ou notes à corriger).";
    }
    if (s.usedForChild && (s.recreationsLeft ?? 0) > 0 && s.recreateUntil) {
      const n = s.recreationsLeft as number;
      return `Rapport offert utilisé. Vous pouvez encore le recréer ${n} fois, jusqu'au ${formatLongDate(new Date(s.recreateUntil))}.`;
    }
    if (s.usedForChild && s.recreateUntil && (s.recreationsLeft ?? 0) === 0) {
      return "Les 3 recréations du rapport offert de cet enfant sont utilisées.";
    }
    return s.usedForChild
      ? "Le rapport offert pour cet enfant a déjà été utilisé."
      : "Les rapports offerts de ce compte ont déjà été utilisés.";
  }, [report.status, report.statusError]);

  const header = <Stack.Screen options={{ title: "Préparer la visite" }} />;

  if (!child) {
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: nc.background }]}>
        {header}
        <Text style={[styles.body, styles.pad, { color: nc.textStrong }]}>
          {paramChildId ? "Cet enfant est introuvable." : "Aucun enfant sélectionné."}
        </Text>
      </SafeAreaView>
    );
  }

  if (permissionsLoading) {
    return (
      <SafeAreaView style={[styles.flex, styles.center, { backgroundColor: nc.background }]}>
        {header}
        <ActivityIndicator color={nc.todayAccent} accessibilityLabel="Chargement" />
      </SafeAreaView>
    );
  }

  if (!permissions.role) {
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: nc.background }]}>
        {header}
        <Text style={[styles.body, styles.pad, { color: nc.textStrong }]}>Vous n’avez pas accès à cet enfant.</Text>
      </SafeAreaView>
    );
  }

  const preview = report.preview;

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: nc.background }]} edges={["bottom"]}>
      {header}
      {showPaywall && (
        <PaywallPrompt trigger="pdf_export_limit" variant="banner" onDismiss={() => setShowPaywall(false)} />
      )}
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <Text style={[styles.title, { color: nc.textStrong }]} accessibilityRole="header">
          Rapport pour le pédiatre
        </Text>
        <Text style={[styles.body, { color: nc.textLight }]}>
          Un document de 2 à 3 pages à montrer ou envoyer au médecin : croissance, températures, médicaments, vaccins,
          alimentation, couches et sommeil, tels que vous les avez saisis.
        </Text>
        <Text style={[styles.childName, { color: nc.textStrong }]}>{child.name}</Text>

        {!isParent ? (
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
              {periods.map((p) => {
                const selected = p.id === choice;
                return (
                  <TouchableOpacity
                    key={p.id}
                    style={[styles.radio, { backgroundColor: nc.backgroundCard, borderColor: selected ? nc.todayAccent : nc.borderLight }]}
                    onPress={() => setChoice(p.id)}
                    disabled={busy}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: selected, selected, disabled: busy }}
                    accessibilityLabel={`${p.label}, ${p.hint}`}
                  >
                    <View style={[styles.dot, { borderColor: nc.todayAccent }]}>
                      {selected && <View style={[styles.dotInner, { backgroundColor: nc.todayAccent }]} />}
                    </View>
                    <View style={styles.flex}>
                      <Text style={[styles.radioLabel, { color: nc.textStrong }]}>{p.label}</Text>
                      <Text style={[styles.hint, { color: nc.textLight }]}>{p.hint}</Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>
            {choice === "custom" && (
              <View style={[styles.card, { backgroundColor: nc.backgroundCard }]}>
                <DateTimePickerRow label="Du" value={customFrom} mode="date" colorScheme={colorScheme} maximumDate={customTo} onChange={setCustomFrom} disabled={busy} />
                <DateTimePickerRow label="Au" value={customTo} mode="date" colorScheme={colorScheme} minimumDate={customFrom} maximumDate={new Date()} onChange={setCustomTo} disabled={busy} />
              </View>
            )}

            <Text style={[styles.section, { color: nc.textStrong }]} accessibilityRole="header">
              Notes pour le médecin (facultatif)
            </Text>
            <TextInput
              style={[styles.notes, { color: nc.textStrong, backgroundColor: nc.backgroundCard, borderColor: nc.borderLight }]}
              value={notes}
              onChangeText={setNotes}
              editable={!busy}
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
              disabled={busy}
              accessibilityRole="button"
              accessibilityLabel={preview ? "Mettre à jour l’aperçu" : "Voir l’aperçu"}
              accessibilityState={{ disabled: busy, busy: report.loading }}
              accessibilityHint="L’aperçu est gratuit et ne compte pas votre rapport offert"
            >
              {report.loading ? (
                <ActivityIndicator color={nc.todayAccent} accessibilityLabel="Préparation de l’aperçu" />
              ) : (
                <Text style={[styles.buttonText, { color: nc.todayAccent }]}>
                  {preview ? "Mettre à jour l’aperçu" : "Voir l’aperçu"}
                </Text>
              )}
            </TouchableOpacity>

            <View accessibilityLiveRegion="polite">
              {error ? <Text style={[styles.body, { color: nc.errorText }]}>{error}</Text> : null}
              {notice ? <Text style={[styles.body, { color: nc.textStrong }]}>{notice}</Text> : null}
            </View>

            {preview && (
              <>
                <Text ref={periodTextRef} style={[styles.body, { color: nc.textLight }]}>
                  Rapport {range(preview.model.header.period.from, preview.model.header.period.to)}
                  {preview.truncated ? " (volume très important : rapport incomplet)" : ""}
                </Text>
                {screenReader ? (
                  // Lecteur d'écran : résumé natif lisible, l'aperçu PDF n'étant pas fiable pour TalkBack.
                  // Pas de libellé : il remplacerait la lecture des lignes (les chiffres).
                  <View style={[styles.card, { backgroundColor: nc.backgroundCard }]} accessible>
                    {preview.model.summary.map((s) => (
                      <Text key={s.label} style={[styles.body, { color: nc.textStrong }]}>
                        {s.label} : {s.value}
                      </Text>
                    ))}
                    <Text style={[styles.body, { color: nc.textStrong }]}>
                      Jours avec une saisie : {preview.model.quality.daysWithEntries} sur {preview.model.quality.daysInPeriod}
                    </Text>
                  </View>
                ) : (
                  <View style={[styles.previewBox, { borderColor: nc.borderLight }]}>
                    <WebView
                      originWhitelist={["about:blank"]}
                      source={{ html: preview.html }}
                      javaScriptEnabled={false}
                      setSupportMultipleWindows={false}
                      nestedScrollEnabled
                      style={styles.preview}
                      importantForAccessibility="no-hide-descendants"
                    />
                  </View>
                )}
                {statusText ? <Text style={[styles.body, { color: nc.textStrong }]}>{statusText}</Text> : null}
                <TouchableOpacity
                  style={[styles.button, { backgroundColor: nc.todayAccent }]}
                  onPress={onGenerate}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel="Créer le PDF et le partager"
                  accessibilityState={{ disabled: busy, busy: report.generating }}
                >
                  {report.generating ? (
                    <ActivityIndicator color={nc.onTodayAccent} accessibilityLabel="Création du PDF" />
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
  center: { alignItems: "center", justifyContent: "center" },
  pad: { padding: 20 },
  content: { padding: 20, gap: 12, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: "700" },
  childName: { fontSize: 18, fontWeight: "600" },
  section: { fontSize: 17, fontWeight: "600", marginTop: 8 },
  body: { fontSize: 15, lineHeight: 22 },
  hint: { fontSize: 14, lineHeight: 20 },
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
