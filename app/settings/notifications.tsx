import { Ionicons } from "@expo/vector-icons";
import { Picker } from "@react-native-picker/picker";
import * as Haptics from "expo-haptics";
import { Stack } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ThemedText } from "@/components/themed-text";
import { DateTimePickerRow } from "@/components/ui/DateTimePickerRow";
import { InfoModal } from "@/components/ui/InfoModal";
import { SkeletonList } from "@/components/ui/Skeleton";
import { getNeutralColors } from "@/constants/dashboardColors";
import { Colors } from "@/constants/theme";
import { useToast } from "@/contexts/ToastContext";
import { useColorScheme } from "@/hooks/use-color-scheme";
import { cancelAllExamReminders } from "@/services/examReminderService";
import { setExamRemindersSetting } from "@/services/examReminderSettingStore";
import { captureServiceError } from "@/utils/errorReporting";
import {
  isDevicePushEnabled,
  setDevicePushEnabled,
} from "@/services/pushTokenService";
import {
  mettreAJourPreferencesNotifications,
  obtenirPreferencesNotifications,
  obtenirPreferencesNotificationsEnCache,
} from "@/services/userPreferencesService";
import {
  DEFAULT_QUIET_HOURS,
  dateToHHMM,
  getDeviceTimeZone,
  hhmmToDate,
  normalizeQuietHours,
  type QuietHours,
} from "@/utils/quietHours";
import * as Notifications from "expo-notifications";
import { reportNotificationPermission } from "@/services/notificationPermissionStore";

/** Délai avant d'écrire une heure choisie : le sélecteur iOS notifie à chaque cran. */
const QUIET_HOURS_SAVE_DELAY_MS = 800;

export default function NotificationsScreen() {
  const colorScheme = useColorScheme() ?? "light";
  const nc = getNeutralColors(colorScheme);
  const { showToast, showActionToast } = useToast();

  const [pushEnabled, setPushEnabled] = useState(true);
  const [emailEnabled, setEmailEnabled] = useState(false);

  const [marketing, setMarketing] = useState(false);
  const [updates, setUpdates] = useState(true);
  const [tips, setTips] = useState(false);
  const [insightsEnabled, setInsightsEnabled] = useState(true);
  const [correlationsEnabled, setCorrelationsEnabled] = useState(true);
  const [examReminders, setExamReminders] = useState(true);
  const [remindersEnabled, setRemindersEnabled] = useState(true);
  const [reminderThresholds, setReminderThresholds] = useState({
    repas: 0,
    pompages: 0,
    changes: 0,
    vitamines: 0,
  });
  const [quietHours, setQuietHours] = useState<QuietHours>(DEFAULT_QUIET_HOURS);
  // Dernière valeur enregistrée (retour arrière en cas d'échec), valeur affichée
  // et écriture différée en cours.
  const savedQuietHoursRef = useRef<QuietHours>(DEFAULT_QUIET_HOURS);
  const quietHoursRef = useRef<QuietHours>(DEFAULT_QUIET_HOURS);
  const quietSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remindersEnabledRef = useRef(true);
  const reminderThresholdsRef = useRef({ repas: 0, pompages: 0, changes: 0, vitamines: 0 });
  const [isLoading, setIsLoading] = useState(true);
  const [modalConfig, setModalConfig] = useState({
    visible: false,
    title: "",
    message: "",
    confirmText: undefined as undefined | string,
    onConfirm: undefined as undefined | (() => void),
  });

  // Préférences reçues (cache de l'appareil, puis serveur) appliquées à l'écran.
  // Réglages touchés par l'utilisateur : une réponse tardive ne les écrase pas,
  // mais met à jour tous les autres (avant, un seul toucher faisait ignorer
  // toute la réponse du serveur).
  const touchedRef = useRef(new Set<string>());
  const touch = (key: string) => touchedRef.current.add(key);
  // Réponse du serveur appliquée : le cache, plus ancien, ne passe plus.
  const serverAppliedRef = useRef(false);
  const applyPreferences = useCallback((preferences: Awaited<ReturnType<typeof obtenirPreferencesNotifications>>) => {
      const free = (key: string) => !touchedRef.current.has(key);
      if (free("email")) setEmailEnabled(preferences.email);
      if (free("marketing")) setMarketing(preferences.marketing);
      if (free("updates")) setUpdates(preferences.updates);
      if (free("tips")) setTips(preferences.tips);
      if (free("insights")) setInsightsEnabled(preferences.insights ?? true);
      if (free("correlations")) setCorrelationsEnabled(preferences.correlations ?? true);
      if (free("examReminders")) setExamReminders(preferences.examReminders ?? true);
      const loadedThresholds = {
        repas: preferences.reminders?.thresholds?.repas ?? 0,
        pompages: preferences.reminders?.thresholds?.pompages ?? 0,
        changes: preferences.reminders?.thresholds?.changes ?? 0,
        vitamines: preferences.reminders?.thresholds?.vitamines ?? 0,
      };
      const allDisabled = Object.values(loadedThresholds).every(
        (value) => value === 0,
      );
      if (free("reminders")) {
        setRemindersEnabled(
          allDisabled ? false : (preferences.reminders?.enabled ?? true),
        );
        setReminderThresholds(loadedThresholds);
      }
      const loadedQuietHours = normalizeQuietHours(preferences.reminders?.quietHours);
      savedQuietHoursRef.current = loadedQuietHours;
      if (free("quietHours")) {
        quietHoursRef.current = loadedQuietHours;
        setQuietHours(loadedQuietHours);
      }
  }, []);

  useEffect(() => {
    let isMounted = true;
    // Affichage immédiat avec les préférences déjà sur l'appareil : avant,
    // l'écran restait sur le squelette jusqu'à la réponse du serveur.
    void obtenirPreferencesNotificationsEnCache().then((cached) => {
      if (!isMounted || !cached || serverAppliedRef.current) return;
      applyPreferences(cached);
      setIsLoading(false);
    });
    isDevicePushEnabled()
      .then((on) => {
        if (isMounted && !touchedRef.current.has("push")) setPushEnabled(on);
      })
      .catch(() => {
        // Lecture impossible : l'interrupteur garde sa valeur affichée.
      });
    const loadPreferences = async () => {
      try {
        const preferences = await obtenirPreferencesNotifications();
        if (!isMounted) return;
        serverAppliedRef.current = true;
        applyPreferences(preferences);
      } catch (error) {
        if (!isMounted) return;
        setModalConfig({
          visible: true,
          title: "Erreur",
          message: "Impossible de charger les préférences de notifications.",
          confirmText: undefined,
          onConfirm: undefined,
        });
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    loadPreferences();
    return () => {
      isMounted = false;
    };
  }, [applyPreferences]);

  // P17a: Memoize callback
  const closeModal = useCallback(() => {
    setModalConfig((prev) => ({
      ...prev,
      visible: false,
      confirmText: undefined,
      onConfirm: undefined,
    }));
  }, []);

  // P17a: Memoize callback
  const ensurePushPermission = useCallback(async () => {
    if (Platform.OS === "web") {
      setModalConfig({
        visible: true,
        title: "Non disponible",
        message: "Les notifications push ne sont pas disponibles sur le web.",
        confirmText: undefined,
        onConfirm: undefined,
      });
      return false;
    }

    try {
      const current = await Notifications.getPermissionsAsync();
      reportNotificationPermission(current.status);
      if (current.status === "granted") return true;

      const requested = await Notifications.requestPermissionsAsync();
      reportNotificationPermission(requested.status);
      if (requested.status === "granted") return true;

      setModalConfig({
        visible: true,
        title: "Autorisation requise",
        message:
          "Pour activer les notifications push, autorisez-les dans les réglages du système.",
        confirmText: "Ouvrir les réglages",
        onConfirm: () => {
          Linking.openSettings();
        },
      });
    } catch (error) {
      setModalConfig({
        visible: true,
        title: "Erreur",
        message: "Impossible de vérifier les autorisations de notifications.",
        confirmText: undefined,
        onConfirm: undefined,
      });
    }

    return false;
  }, []);

  const handleToggle = async (
    key: "push" | "email" | "marketing" | "updates" | "tips" | "insights" | "correlations" | "examReminders",
    value: boolean,
  ) => {
    if (isLoading) return;
    touch(key);
    const previousValue = {
      push: pushEnabled,
      email: emailEnabled,
      marketing,
      updates,
      tips,
      insights: insightsEnabled,
      correlations: correlationsEnabled,
      examReminders,
    }[key];

    const setters = {
      push: setPushEnabled,
      email: setEmailEnabled,
      marketing: setMarketing,
      updates: setUpdates,
      tips: setTips,
      insights: setInsightsEnabled,
      correlations: setCorrelationsEnabled,
      examReminders: setExamReminders,
    };

    if (key === "push" && value) {
      const allowed = await ensurePushPermission();
      if (!allowed) return;
    }

    // P8b: Haptic feedback on toggle
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setters[key](value);

    try {
      // Push toggle → per-device enabled flag dans device_tokens
      if (key === "push") {
        await setDevicePushEnabled(value);
      } else {
        await mettreAJourPreferencesNotifications({ [key]: value });
        // Accueil prévenu tout de suite : réactivé, le rappel est replanifié sans relance.
        if (key === "examReminders") setExamRemindersSetting(value);
        // Rappel des examens coupé : annule aussi ceux déjà planifiés pour les autres enfants.
        if (key === "examReminders" && !value) {
          const cancelled = await cancelAllExamReminders().then(
            () => true,
            (e) => {
              captureServiceError(e, { service: "examReminders", operation: "cancelAllOnOptOut" });
              return false;
            },
          );
          if (!cancelled) {
            showToast("Préférence enregistrée, mais un rappel déjà prévu n’a pas pu être annulé. Réessayez plus tard.");
            return;
          }
        }
        // Réactivé sans autorisation de notifications : le dire, sinon rien n'arrivera.
        if (key === "examReminders" && value) {
          const { status } = await Notifications.getPermissionsAsync().catch(() => ({ status: "undetermined" as const }));
          if (status === "denied") {
            showToast("Préférence enregistrée. Autorisez les notifications de SuiviBaby dans les réglages du téléphone pour recevoir ce rappel.");
            return;
          }
        }
      }
      // P6: Toast on save success
      showToast("Préférence enregistrée");
    } catch (error) {
      setters[key](previousValue);
      // P27: Error retry toast
      showActionToast("Impossible de mettre à jour", "Réessayer", () =>
        handleToggle(key, value),
      );
    }
  };

  const renderSwitch = (
    value: boolean,
    onValueChange: (value: boolean) => void,
    label?: string,
    description?: string,
  ) => (
    <Switch
      value={value}
      onValueChange={onValueChange}
      disabled={isLoading}
      trackColor={{
        false: nc.textMuted + "30",
        true: Colors[colorScheme].tint + "50",
      }}
      thumbColor={value ? Colors[colorScheme].tint : nc.backgroundCard}
      ios_backgroundColor={nc.textMuted + "30"}
      accessibilityRole="switch"
      accessibilityLabel={label}
      // La description du réglage est lue au focus (le rôle « interrupteur »
      // dit déjà qu'on l'active ou le désactive).
      accessibilityHint={description ?? (value ? "Appuyez pour désactiver" : "Appuyez pour activer")}
      accessibilityState={{ checked: value, disabled: isLoading }}
    />
  );

  const renderSettingItem = (
    title: string,
    description: string,
    value: boolean,
    onValueChange: (value: boolean) => void,
  ) => (
    <View style={styles.settingItem}>
      <View style={styles.settingContent}>
        <ThemedText style={styles.settingTitle}>{title}</ThemedText>
        <Text style={[styles.settingDescription, { color: nc.textLight }]}>
          {description}
        </Text>
      </View>
      {renderSwitch(value, onValueChange, title, description)}
    </View>
  );

  const updateReminders = async (
    next: Partial<typeof reminderThresholds> | { enabled: boolean },
  ) => {
    touch("reminders");
    const previousEnabled = remindersEnabled;
    const previousThresholds = reminderThresholds;

    const nextThresholds =
      "enabled" in next
        ? reminderThresholds
        : { ...reminderThresholds, ...next };
    const nextEnabled = "enabled" in next ? next.enabled : remindersEnabled;

    // P8b: Haptic feedback on reminder change
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setRemindersEnabled(nextEnabled);
    setReminderThresholds(nextThresholds);

    try {
      // Seule la clé touchée part (interrupteur ou un seuil) : le serveur la
      // fusionne avec sa version, sans réécrire les autres seuils affichés.
      await mettreAJourPreferencesNotifications({
        reminders: "enabled" in next ? { enabled: nextEnabled } : { thresholds: next },
      });
      // P6: Toast on save success
      showToast("Rappel mis à jour");
    } catch (error) {
      setRemindersEnabled(previousEnabled);
      setReminderThresholds(previousThresholds);
      // P27: Error retry toast
      showActionToast(
        "Impossible de mettre à jour les rappels",
        "Réessayer",
        () => updateReminders(next),
      );
    }
  };

  // Les écritures différées lisent l'état courant des rappels via des refs.
  useEffect(() => {
    remindersEnabledRef.current = remindersEnabled;
    reminderThresholdsRef.current = reminderThresholds;
  }, [remindersEnabled, reminderThresholds]);

  // Champs des heures calmes touchés depuis le dernier enregistrement : seuls
  // eux partent (sinon l'écran réécrivait aussi les autres, peut-être anciens).
  const quietPatchRef = useRef<Partial<QuietHours>>({});
  const saveQuietHours = useCallback(
    async (value: QuietHours) => {
      const patch = quietPatchRef.current;
      quietPatchRef.current = {};
      try {
        await mettreAJourPreferencesNotifications({
          reminders: {
            // Le fuseau du téléphone accompagne toujours les heures : le serveur
            // les applique à l'heure locale de cet appareil.
            quietHours: { ...patch, timeZone: getDeviceTimeZone() },
          },
        });
        savedQuietHoursRef.current = value;
        showToast("Heures calmes mises à jour");
      } catch (error) {
        quietHoursRef.current = savedQuietHoursRef.current;
        setQuietHours(savedQuietHoursRef.current);
        showActionToast("Impossible de mettre à jour les heures calmes", "Réessayer", () =>
          updateQuietHours(value, true),
        );
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [showToast, showActionToast],
  );

  /** Bascule : écriture immédiate. Heures : écriture différée (dernier choix). */
  const updateQuietHours = useCallback(
    (patch: Partial<QuietHours>, immediate = false) => {
      touchedRef.current.add("quietHours");
      quietPatchRef.current = { ...quietPatchRef.current, ...patch };
      const next = { ...quietHoursRef.current, ...patch };
      quietHoursRef.current = next;
      setQuietHours(next);
      if (quietSaveTimerRef.current) clearTimeout(quietSaveTimerRef.current);
      quietSaveTimerRef.current = null;
      if (immediate) {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        saveQuietHours(next);
      } else {
        quietSaveTimerRef.current = setTimeout(() => {
          quietSaveTimerRef.current = null;
          saveQuietHours(quietHoursRef.current);
        }, QUIET_HOURS_SAVE_DELAY_MS);
      }
    },
    [saveQuietHours],
  );

  // Quitter l'écran avec un choix d'heure en attente : on l'enregistre.
  useEffect(
    () => () => {
      if (quietSaveTimerRef.current) {
        clearTimeout(quietSaveTimerRef.current);
        quietSaveTimerRef.current = null;
        saveQuietHours(quietHoursRef.current);
      }
    },
    [saveQuietHours],
  );

  const renderReminderItem = (
    label: string,
    description: string,
    value: number,
    maxHours: number,
    onChange: (nextValue: number) => void,
  ) => {
    const isDisabled = !remindersEnabled;
    const isRowMuted = remindersEnabled && value === 0;
    return (
      <View style={styles.settingItem}>
        <View style={styles.settingContent}>
          <ThemedText
            style={[
              styles.settingTitle,
              (isDisabled || isRowMuted) && styles.settingTitleDisabled,
            ]}
          >
            {label}
          </ThemedText>
          <Text
            style={[
              styles.settingDescription,
              { color: nc.textLight },
              (isDisabled || isRowMuted) && styles.settingDescriptionDisabled,
            ]}
          >
            {description}
          </Text>
        </View>
        <View
          style={[
            styles.pickerContainer,
            {
              borderColor: nc.borderLight,
              backgroundColor: nc.backgroundPressed,
            },
            isDisabled && styles.pickerContainerDisabled,
          ]}
        >
          <Picker
            selectedValue={value}
            onValueChange={(itemValue) => onChange(Number(itemValue))}
            enabled={!isLoading && remindersEnabled}
            mode={Platform.OS === "android" ? "dropdown" : "dialog"}
            accessibilityLabel={`${label} - délai de rappel`}
            style={[
              styles.picker,
              {
                color: isDisabled ? nc.textMuted : nc.textStrong,
                backgroundColor:
                  Platform.OS === "ios"
                    ? nc.backgroundPressed
                    : "transparent",
                height: Platform.OS === "ios" ? 120 : 54,
              },
            ]}
            itemStyle={{
              color: isDisabled ? nc.textMuted : nc.textStrong,
              fontSize: 14,
              height: 120,
            }}
            dropdownIconColor={nc.textMuted}
          >
            <Picker.Item
              label="Aucun"
              value={0}
              color={isDisabled ? nc.textMuted : nc.textStrong}
            />
            {Array.from({ length: maxHours }, (_, index) => index + 1).map(
              (hour) => (
                <Picker.Item
                  key={hour}
                  label={`${hour} h`}
                  value={hour}
                  color={isDisabled ? nc.textMuted : nc.textStrong}
                />
              ),
            )}
          </Picker>
        </View>
      </View>
    );
  };

  return (
    <View style={[styles.screen, { backgroundColor: nc.background }]}>
      <SafeAreaView
        style={[styles.container, { backgroundColor: nc.background }]}
        edges={["bottom"]}
      >
        <Stack.Screen
          options={{
            title: "Notifications",
            headerBackTitle: "Retour",
          }}
        />
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {isLoading ? (
            // Real switch values are not known yet: avoid showing defaults that then flip.
            <SkeletonList rows={6} />
          ) : (
            <>
          <View
            style={[styles.section, { backgroundColor: nc.backgroundCard }]}
          >
            <ThemedText
              style={[styles.sectionTitle, { color: Colors[colorScheme].tint }]}
            >
              Canaux
            </ThemedText>
            {renderSettingItem(
              "Notifications push",
              "Recevoir des notifications sur votre appareil",
              pushEnabled,
              (value) => handleToggle("push", value),
            )}
            {renderSettingItem(
              "Récap hebdomadaire par email",
              "Recevoir un résumé de la semaine par email",
              emailEnabled,
              (value) => handleToggle("email", value),
            )}
          </View>

          <View
            style={[styles.section, { backgroundColor: nc.backgroundCard }]}
          >
            <ThemedText
              style={[styles.sectionTitle, { color: Colors[colorScheme].tint }]}
            >
              Rappels de suivi
            </ThemedText>
            {renderSettingItem(
              "Activer les rappels",
              "Recevoir une alerte si un suivi dépasse le délai choisi",
              remindersEnabled,
              (value) => updateReminders({ enabled: value }),
            )}
            {renderReminderItem(
              "Repas",
              "Délai maximum avant rappel",
              reminderThresholds.repas,
              12,
              (value) => updateReminders({ repas: value }),
            )}
            {renderReminderItem(
              "Pompages",
              "Délai maximum avant rappel",
              reminderThresholds.pompages,
              12,
              (value) => updateReminders({ pompages: value }),
            )}
            {renderReminderItem(
              "Changes",
              "Délai maximum avant rappel",
              reminderThresholds.changes,
              12,
              (value) => updateReminders({ changes: value }),
            )}
            {renderReminderItem(
              "Vitamines",
              "Délai maximum avant rappel (24h max)",
              reminderThresholds.vitamines,
              24,
              (value) => updateReminders({ vitamines: value }),
            )}
            {renderSettingItem(
              "Pas de rappels la nuit",
              quietHours.enabled
                ? `Aucun rappel entre ${quietHours.start} et ${quietHours.end}, à l'heure de cet appareil. Un rappel encore dû part ensuite.`
                : "Les rappels peuvent arriver à toute heure.",
              quietHours.enabled,
              (value) => updateQuietHours({ enabled: value }, true),
            )}
            {quietHours.enabled && (
              <View style={styles.quietTimes}>
                <DateTimePickerRow
                  label="Début"
                  accessibilityLabel="Début des heures calmes"
                  value={hhmmToDate(quietHours.start)}
                  mode="time"
                  colorScheme={colorScheme}
                  disabled={isLoading}
                  onChange={(date) => updateQuietHours({ start: dateToHHMM(date) })}
                />
                <DateTimePickerRow
                  label="Fin"
                  accessibilityLabel="Fin des heures calmes"
                  value={hhmmToDate(quietHours.end)}
                  mode="time"
                  colorScheme={colorScheme}
                  disabled={isLoading}
                  onChange={(date) => updateQuietHours({ end: dateToHHMM(date) })}
                />
                {quietHours.start === quietHours.end && (
                  <Text style={[styles.settingDescription, { color: nc.textLight }]}>
                    Début et fin identiques : aucune pause, les rappels restent actifs
                    à toute heure.
                  </Text>
                )}
              </View>
            )}
          </View>

          <View
            style={[styles.section, { backgroundColor: nc.backgroundCard }]}
          >
            <ThemedText
              style={[styles.sectionTitle, { color: Colors[colorScheme].tint }]}
            >
              Contenu intelligent
            </ThemedText>
            {renderSettingItem(
              "Rappel des examens",
              "Un rappel 3 jours avant la période de chaque examen de santé obligatoire, sans le prénom de l’enfant",
              examReminders,
              (value) => handleToggle("examReminders", value),
            )}
            {renderSettingItem(
              "Analyses",
              "Afficher les analyses basées sur les données de votre bébé",
              insightsEnabled,
              (value) => handleToggle("insights", value),
            )}
            {renderSettingItem(
              "Corrélations",
              "Afficher les corrélations entre différents types de données",
              correlationsEnabled,
              (value) => handleToggle("correlations", value),
            )}
          </View>

          <View
            style={[styles.section, { backgroundColor: nc.backgroundCard }]}
          >
            <ThemedText
              style={[styles.sectionTitle, { color: Colors[colorScheme].tint }]}
            >
              Infos
            </ThemedText>
            {renderSettingItem(
              "Actualités et mises à jour",
              "Nouvelles fonctionnalités et améliorations",
              updates,
              (value) => handleToggle("updates", value),
            )}
            {renderSettingItem(
              "Conseils santé",
              "Conseils et astuces pour votre santé",
              tips,
              (value) => handleToggle("tips", value),
            )}
            {renderSettingItem(
              "Offres promotionnelles",
              "Informations sur les offres et promotions",
              marketing,
              (value) => handleToggle("marketing", value),
            )}
          </View>

          <View
            style={[styles.infoBox, { backgroundColor: nc.backgroundCard }]}
          >
            <Ionicons
              name="information-circle"
              size={24}
              color={Colors[colorScheme].tint}
            />
            <ThemedText style={styles.infoText}>
              Vous pouvez modifier vos préférences à tout moment. Les
              notifications critiques relatives à la sécurité ne peuvent pas
              être désactivées.
            </ThemedText>
          </View>
            </>
          )}
        </ScrollView>
        <InfoModal
          visible={modalConfig.visible}
          title={modalConfig.title}
          message={modalConfig.message}
          confirmText={modalConfig.confirmText}
          backgroundColor={nc.background}
          textColor={nc.textStrong}
          onClose={closeModal}
          onConfirm={modalConfig.onConfirm}
        />
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  container: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
  },
  section: {
    marginBottom: 24,
    borderRadius: 12,
    padding: 16,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 16,
    // fontSize: 12,
    // fontWeight: '700',
    // textTransform: 'uppercase',
    // letterSpacing: 1,
    // marginBottom: 16,
  },
  settingItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 12,
  },
  settingContent: {
    flex: 1,
    marginRight: 16,
  },
  settingTitle: {
    fontSize: 16,
    fontWeight: "500",
    marginBottom: 4,
  },
  settingDescription: {
    fontSize: 13,
    lineHeight: 18,
  },
  quietTimes: {
    paddingBottom: 8,
  },
  settingTitleDisabled: {
    opacity: 0.5,
  },
  settingDescriptionDisabled: {
    opacity: 0.5,
  },
  pickerContainer: {
    minWidth: 120,
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  pickerContainerDisabled: {
    opacity: 0.6,
  },
  picker: {
    width: 120,
    height: 54,
  },
  infoBox: {
    flexDirection: "row",
    padding: 16,
    borderRadius: 12,
    marginBottom: 24,
    gap: 12,
  },
  infoText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
  },
});
