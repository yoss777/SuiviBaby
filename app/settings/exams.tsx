// Calendrier des examens obligatoires (docs/strategie/CALENDRIER_EXAMENS_CADRAGE.md).
// Fenêtres officielles converties en dates ; jamais « en retard ». Un Parent note
// la date d'un examen, l'annule ou masque un examen non noté ; les autres lisent.
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { DateTimePickerRow } from "@/components/ui/DateTimePickerRow";
import { getNeutralColors } from "@/constants/dashboardColors";
import { EARLY_EXAM_COUNT, EXAMS_DISCLAIMER, EXAMS_PRETERM_NOTE, EXAMS_SOURCE } from "@/constants/mandatoryExams";
import { useAuth } from "@/contexts/AuthContext";
import { useBaby } from "@/contexts/BabyContext";
import { useToast } from "@/contexts/ToastContext";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { useChildPermissions } from "@/hooks/useChildPermissions";
import { useExams } from "@/hooks/useExams";
import { clearExam, hideExam, markExamDone } from "@/services/examRepository";
import { isOnline } from "@/services/offlineQueueService";
import { captureServiceError } from "@/utils/errorReporting";
import { parseBirthDateOrNull } from "@/utils/ageUtils";
import { deName } from "@/utils/frenchElision";
import { nextExam, type ScheduledExam } from "@/utils/examSchedule";
import { formatLongDate } from "@/utils/pediatricReportAggregate";

const WRITE_TIMEOUT_MS = 15000;
const OFFLINE_MESSAGE = "Pas de connexion. Réessayez une fois connecté.";

const period = (e: ScheduledExam) => `du ${formatLongDate(e.periodFrom)} au ${formatLongDate(e.periodTo)}`;

function statusText(e: ScheduledExam): string {
  switch (e.status) {
    case "done":
      return `Noté le ${formatLongDate(e.doneAt as Date)}`;
    case "current":
      return "Période en cours";
    case "upcoming":
      return "À venir";
    case "hidden":
      return "Masqué";
    default:
      return "Non noté";
  }
}

export default function ExamsScreen() {
  const params = useLocalSearchParams<{ childId?: string | string[] }>();
  const paramChildId = Array.isArray(params.childId) ? params.childId[0] : params.childId;
  const { activeChild, children } = useBaby();
  const child = paramChildId ? children.find((c) => c.id === paramChildId) ?? null : activeChild;
  const { user } = useAuth();
  const uid = user?.uid ?? "";
  const colorScheme = useColorScheme() ?? "light";
  const nc = getNeutralColors(colorScheme);
  const { showToast } = useToast();
  const permissions = useChildPermissions(child?.id, uid);
  const isParent = permissions.role === "owner" || permissions.role === "admin";

  const { schedule, loading, error, hasBirthDate } = useExams(child?.id, child?.birthDate);
  const birth = useMemo(() => parseBirthDateOrNull(child?.birthDate), [child?.birthDate]);
  // Édition liée à l'enfant : changer d'enfant ferme l'édition en cours.
  const [editingEntry, setEditing] = useState<{ childId: string; key: string; date: Date } | null>(null);
  const editing = editingEntry && editingEntry.childId === child?.id ? editingEntry : null;
  const [saving, setSaving] = useState(false);
  const [showLater, setShowLater] = useState(false);

  const next = useMemo(() => nextExam(schedule), [schedule]);
  const early = schedule.slice(0, EARLY_EXAM_COUNT);
  const later = schedule.slice(EARLY_EXAM_COUNT);

  const run = useCallback(
    async (work: () => Promise<void>, done: string) => {
      if (saving) return;
      setSaving(true);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // Hors ligne, l'écriture resterait en attente (cache en mémoire) : on le dit.
        if (!(await isOnline())) {
          showToast(OFFLINE_MESSAGE);
          return;
        }
        const timedOut = new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => resolve("timeout"), WRITE_TIMEOUT_MS);
        });
        if ((await Promise.race([work(), timedOut])) === "timeout") {
          showToast(OFFLINE_MESSAGE);
          return;
        }
        showToast(done);
        setEditing(null);
      } catch (e) {
        captureServiceError(e, { service: "exams", operation: "write" });
        showToast("Enregistrement impossible. Réessayez.");
      } finally {
        if (timer) clearTimeout(timer);
        setSaving(false);
      }
    },
    [saving, showToast],
  );

  if (!child) {
    return (
      <SafeAreaView style={[styles.flex, { backgroundColor: nc.background }]}>
        <Stack.Screen options={{ title: "Examens" }} />
        <Text style={[styles.body, styles.pad, { color: nc.textStrong }]}>
          {paramChildId ? "Cet enfant est introuvable." : "Aucun enfant sélectionné."}
        </Text>
      </SafeAreaView>
    );
  }

  const renderExam = (e: ScheduledExam) => {
    const isEditing = editing?.key === e.key;
    return (
      <View key={e.key} style={[styles.card, { backgroundColor: nc.backgroundCard }]}>
        <Text style={[styles.examLabel, { color: nc.textStrong }]} accessibilityRole="header">
          {e.label}
        </Text>
        <Text style={[styles.body, { color: nc.textStrong }]}>{period(e)}</Text>
        <Text style={[styles.hint, { color: nc.textLight }]}>
          {e.officialPeriod}
          {e.certificate ? ". Le médecin remplit un certificat de santé." : ""}
        </Text>
        <Text style={[styles.status, { color: nc.textStrong }]}>{statusText(e)}</Text>

        {isParent && isEditing && (
          <>
            <DateTimePickerRow
              label="Date de l’examen"
              value={editing.date}
              mode="date"
              colorScheme={colorScheme}
              maximumDate={new Date()}
              minimumDate={birth ?? undefined}
              showYear
              onChange={(date) => setEditing({ childId: child.id, key: e.key, date })}
            />
            <View style={styles.row}>
              <TouchableOpacity
                style={[styles.button, styles.secondary, { borderColor: nc.textLight }]}
                onPress={() => setEditing(null)}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel={`Annuler, ${e.label.toLowerCase()}`}
              >
                <Text style={[styles.buttonText, { color: nc.textStrong }]}>Annuler</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.button, { backgroundColor: nc.todayAccent }]}
                onPress={() => run(() => markExamDone(child.id, e.key, editing.date, uid), "Examen noté")}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel={`Enregistrer la date de l’${e.label.toLowerCase()}`}
                accessibilityState={{ disabled: saving, busy: saving }}
              >
                {saving ? (
                  <ActivityIndicator color={nc.onTodayAccent} accessibilityLabel="Enregistrement" />
                ) : (
                  <Text style={[styles.buttonText, { color: nc.onTodayAccent }]}>Enregistrer</Text>
                )}
              </TouchableOpacity>
            </View>
          </>
        )}

        {isParent && !isEditing && (
          <View style={styles.row}>
            {e.status === "done" ? (
              <TouchableOpacity
                style={[styles.button, styles.secondary, { borderColor: nc.textLight }]}
                onPress={() => run(() => clearExam(child.id, e.key, uid), "Date retirée")}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel={`Retirer la date de l’${e.label.toLowerCase()}`}
              >
                <Text style={[styles.buttonText, { color: nc.textStrong }]}>Retirer la date</Text>
              </TouchableOpacity>
            ) : e.status === "hidden" ? (
              <TouchableOpacity
                style={[styles.button, styles.secondary, { borderColor: nc.textLight }]}
                onPress={() => run(() => clearExam(child.id, e.key, uid), "Examen réaffiché")}
                disabled={saving}
                accessibilityRole="button"
                accessibilityLabel={`Réafficher l’${e.label.toLowerCase()}`}
              >
                <Text style={[styles.buttonText, { color: nc.textStrong }]}>Réafficher</Text>
              </TouchableOpacity>
            ) : (
              <>
                {e.status !== "upcoming" && (
                  <TouchableOpacity
                    style={[styles.button, { backgroundColor: nc.todayAccent }]}
                    onPress={() => {
                      setEditing({ childId: child.id, key: e.key, date: new Date() });
                      AccessibilityInfo.announceForAccessibility(
                        `Choisissez la date de l’${e.label.toLowerCase()}, puis Enregistrer.`,
                      );
                    }}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityLabel={`Fait le…, noter la date de l’${e.label.toLowerCase()}`}
                  >
                    <Text style={[styles.buttonText, { color: nc.onTodayAccent }]}>Fait le…</Text>
                  </TouchableOpacity>
                )}
                {e.status === "notNoted" && (
                  <TouchableOpacity
                    style={[styles.button, styles.secondary, { borderColor: nc.textLight }]}
                    onPress={() => run(() => hideExam(child.id, e.key, uid), "Examen masqué")}
                    disabled={saving}
                    accessibilityRole="button"
                    accessibilityLabel={`Masquer l’${e.label.toLowerCase()}`}
                  >
                    <Text style={[styles.buttonText, { color: nc.textStrong }]}>Masquer</Text>
                  </TouchableOpacity>
                )}
              </>
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={[styles.flex, { backgroundColor: nc.background }]} edges={["bottom"]}>
      <Stack.Screen options={{ title: "Examens" }} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: nc.textStrong }]} accessibilityRole="header">
          Examens de santé {deName(child.name)}
        </Text>
        <View style={[styles.card, { backgroundColor: nc.backgroundCard }]}>
          <Text style={[styles.body, { color: nc.textStrong }]}>{EXAMS_DISCLAIMER}</Text>
          {typeof child.termWeeks === "number" && child.termWeeks < 37 ? (
            <Text style={[styles.body, { color: nc.textStrong }]}>{EXAMS_PRETERM_NOTE}</Text>
          ) : null}
        </View>

        {!hasBirthDate ? (
          <Text style={[styles.body, { color: nc.textStrong }]}>
            Ajoutez la date de naissance dans la fiche de l’enfant pour voir le calendrier.
          </Text>
        ) : loading ? (
          <ActivityIndicator color={nc.todayAccent} accessibilityLabel="Chargement des examens" />
        ) : (
          <>
            {error ? (
              <Text style={[styles.body, { color: nc.errorText }]} accessibilityLiveRegion="polite">
                Les examens notés n’ont pas pu être chargés. Les périodes restent affichées.
              </Text>
            ) : null}
            {next && isParent ? (
              <TouchableOpacity
                style={[styles.button, { backgroundColor: nc.todayAccent }]}
                onPress={() => router.push({ pathname: "/settings/pediatric-report", params: { childId: child.id } } as never)}
                accessibilityRole="button"
                accessibilityLabel={`Préparer la visite pour l’${next.label.toLowerCase()}`}
              >
                <Text style={[styles.buttonText, { color: nc.onTodayAccent }]}>Préparer la visite</Text>
              </TouchableOpacity>
            ) : null}

            <Text style={[styles.section, { color: nc.textStrong }]} accessibilityRole="header">
              Les trois premières années
            </Text>
            {early.map(renderExam)}

            <TouchableOpacity
              style={[styles.button, styles.secondary, { borderColor: nc.textLight }]}
              onPress={() => setShowLater((v) => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: showLater }}
            >
              <Text style={[styles.buttonText, { color: nc.textStrong }]}>
                {showLater ? "Masquer les examens de 3 à 16 ans" : "Voir les examens de 3 à 16 ans"}
              </Text>
            </TouchableOpacity>
            {showLater && later.map(renderExam)}

            <Text style={[styles.hint, { color: nc.textLight }]}>{EXAMS_SOURCE}</Text>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  pad: { padding: 20 },
  content: { padding: 20, gap: 12, paddingBottom: 40 },
  title: { fontSize: 22, fontWeight: "700" },
  section: { fontSize: 17, fontWeight: "600", marginTop: 8 },
  examLabel: { fontSize: 17, fontWeight: "600" },
  status: { fontSize: 15, fontWeight: "600" },
  body: { fontSize: 15, lineHeight: 22 },
  hint: { fontSize: 14, lineHeight: 20 },
  card: { borderRadius: 12, padding: 14, gap: 6 },
  row: { flexDirection: "row", gap: 10, marginTop: 6, flexWrap: "wrap" },
  button: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 16, flexGrow: 1 },
  secondary: { borderWidth: 2 },
  buttonText: { fontSize: 16, fontWeight: "600" },
});
