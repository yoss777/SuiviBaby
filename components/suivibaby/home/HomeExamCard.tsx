// Carte d'accueil du calendrier des examens (docs/strategie/CALENDRIER_EXAMENS_CADRAGE.md).
// Visible de 7 jours avant le début de la période jusqu'à sa fin ; texte neutre,
// jamais d'urgence ni de compte à rebours ; aucune proposition commerciale.
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";

import { getNeutralColors } from "@/constants/dashboardColors";
import { useExams } from "@/hooks/useExams";
import { syncExamReminder } from "@/services/examReminderService";
import { notifyExamPermissionChanged } from "@/services/examReminderSettingStore";
import { captureServiceError } from "@/utils/errorReporting";
import { ensureNotificationPermission } from "@/services/localNotificationService";
import type { BirthDateInput } from "@/utils/ageUtils";
import { examForHomeCard } from "@/utils/examSchedule";
import { formatLongDate } from "@/utils/pediatricReportAggregate";
import { normalizeQuietHours, type QuietHours } from "@/utils/quietHours";

interface Props {
  childId: string;
  birthDate: BirthDateInput;
  /** Parent : peut préparer le rapport et noter l'examen. */
  isParent: boolean;
  colorScheme: "light" | "dark";
  /** Réglage « Rappel des examens » (activé par défaut) ; null tant qu'il n'est pas lu. */
  remindersEnabled: boolean | null;
  quietHours?: QuietHours;
}

type Permission = "granted" | "denied" | "undetermined" | null;

function HomeExamCardBase({ childId, birthDate, isParent, colorScheme, remindersEnabled, quietHours }: Props) {
  const nc = getNeutralColors(colorScheme);
  const { schedule, records, error } = useExams(childId, birthDate);
  const [permission, setPermission] = useState<Permission>(null);

  useEffect(() => {
    let alive = true;
    Notifications.getPermissionsAsync()
      .then(({ status }) => alive && setPermission(status as Permission))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  // Heures calmes : nouvel objet à chaque lecture des préférences ; on ne
  // replanifie que si une valeur change.
  const qhKey = quietHours
    ? `${quietHours.enabled}|${quietHours.start}|${quietHours.end}|${quietHours.timeZone ?? ""}`
    : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableQuietHours = useMemo(() => (quietHours ? normalizeQuietHours(quietHours) : undefined), [qhKey]);

  // Rappel J-3 du prochain examen (Parents seulement). Attend le réglage et les
  // examens notés, pour ne pas rappeler un examen déjà fait ni un rappel coupé.
  useEffect(() => {
    if (remindersEnabled === null) return;
    if (isParent && (!records || error)) return;
    syncExamReminder(childId, schedule, isParent && remindersEnabled, stableQuietHours).catch((e) =>
      captureServiceError(e, { service: "examReminders", operation: "sync" }),
    );
  }, [childId, schedule, records, error, isParent, remindersEnabled, stableQuietHours, permission]);

  const askPermission = useCallback(async () => {
    const granted = await ensureNotificationPermission().catch(() => false);
    setPermission(granted ? "granted" : "denied");
    // Les rappels des autres enfants suivent tout de suite (pas au lancement suivant).
    if (granted) notifyExamPermissionChanged();
  }, []);

  const exam = examForHomeCard(schedule, new Date());
  // Examens notés illisibles : pas de carte (elle pourrait annoncer un examen déjà fait).
  if (!exam || error) return null;

  const inPeriod = exam.status === "current";
  const title = inPeriod ? `${exam.label} : période en cours` : `${exam.label} : bientôt`;
  const range = `Du ${formatLongDate(exam.periodFrom)} au ${formatLongDate(exam.periodTo)}`;
  const go = (pathname: string) => router.push({ pathname, params: { childId } } as never);

  return (
    <View style={[styles.card, { backgroundColor: nc.backgroundCard }]}>
      <Text style={[styles.title, { color: nc.textStrong }]} accessibilityRole="header">
        {title}
      </Text>
      <Text style={[styles.body, { color: nc.textLight }]}>{range}</Text>
      <View style={styles.row}>
        {isParent && (
          <TouchableOpacity
            style={[styles.button, { backgroundColor: nc.todayAccent }]}
            onPress={() => go("/settings/pediatric-report")}
            accessibilityRole="button"
            accessibilityLabel={`Préparer la visite pour l’${exam.label.toLowerCase()}`}
          >
            <Text style={[styles.buttonText, { color: nc.onTodayAccent }]}>Préparer la visite</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          style={[styles.button, styles.secondary, { borderColor: nc.textLight }]}
          onPress={() => go("/settings/exams")}
          accessibilityRole="button"
          accessibilityLabel={inPeriod && isParent ? "L’examen a eu lieu ? Noter la date" : "Voir le calendrier des examens"}
        >
          <Text style={[styles.buttonText, { color: nc.textStrong }]}>
            {inPeriod && isParent ? "L’examen a eu lieu ?" : "Voir les examens"}
          </Text>
        </TouchableOpacity>
      </View>
      {isParent && remindersEnabled === true && permission === "undetermined" && exam.status === "upcoming" ? (
        <TouchableOpacity
          style={styles.link}
          onPress={askPermission}
          accessibilityRole="button"
          accessibilityLabel="Recevoir un rappel 3 jours avant la période"
        >
          <Text style={[styles.linkText, { color: nc.textStrong }]}>Recevoir un rappel 3 jours avant</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

export const HomeExamCard = memo(HomeExamCardBase);

const styles = StyleSheet.create({
  card: { borderRadius: 16, padding: 16, gap: 8, marginHorizontal: 16, marginBottom: 12 },
  title: { fontSize: 17, fontWeight: "600" },
  body: { fontSize: 15, lineHeight: 22 },
  row: { flexDirection: "row", gap: 10, flexWrap: "wrap", marginTop: 4 },
  button: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center", paddingHorizontal: 14, flexGrow: 1 },
  secondary: { borderWidth: 2 },
  buttonText: { fontSize: 15, fontWeight: "600" },
  link: { minHeight: 44, justifyContent: "center" },
  linkText: { fontSize: 15, fontWeight: "600", textDecorationLine: "underline" },
});
