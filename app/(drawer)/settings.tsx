import { radius, space } from "@/constants/tokens";
import { Ionicons } from "@expo/vector-icons";
import { SkeletonBlock } from "@/components/ui/Skeleton";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import { useNavigation } from "expo-router/react-navigation";
import Constants from "expo-constants";
import * as Haptics from "expo-haptics";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useGuardedNavigation } from "@/hooks/useGuardedNavigation";
import { getAccessDoc } from "@/services/accessRepository";
import { listenToOwnerDeletionRequests } from "@/services/deletionRequestRepository";
import { listenToUserPreferencesDoc } from "@/services/userPreferencesService";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { IconPulseDots } from "@/components/ui/IconPulseDtos";
import { InfoModal } from "@/components/ui/InfoModal";
import { PromptModal } from "@/components/ui/PromptModal";
import {
  getBackgroundTint,
  getNeutralColors,
} from "@/constants/dashboardColors";
import { useAuth } from "@/contexts/AuthContext";
import { useBaby } from "@/contexts/BabyContext";
import { useThemePreference } from "@/contexts/ThemeContext";
import { themeSummaryLabel } from "@/utils/themeResolution";
import { useColorScheme } from "@/hooks/use-color-scheme";
import {
  cancelAccountDeletion,
  cancelDeletionErrorMessage,
  formatPendingDeletionDate,
  getPendingDeletionDateFromUser,
  getDeletionAuthMethod,
} from "@/services/accountDeletionService";
import {
  disableBiometric,
  enableBiometric,
  getBiometricType,
  isBiometricAvailable,
  isBiometricEnabled,
} from "@/services/biometricAuthService";
import { withdrawHealthConsent } from "@/services/healthConsentService";
import { clearNowWidget } from "@/services/widgetSync";
import { cancelAllExamReminders } from "@/services/examReminderService";
import { cancelAllReminders } from "@/services/localNotificationService";
import { useAccountDeletionFlow } from "@/hooks/useAccountDeletionFlow";
import { useHiddenPhotos } from "@/hooks/useHiddenPhotos";
import { captureServiceError } from "@/utils/errorReporting";
import { isUnauthenticatedError } from "@/utils/networkError";

interface SettingItem {
  id: string;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  description?: string;
  value?: string;
  tag?: string;
  switchValue?: boolean;
  onSwitchChange?: (value: boolean) => void;
  onPress: () => void;
  color?: string;
  disabled?: boolean;
  showChevron?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

export default function SettingsScreen() {
  const colorScheme = useColorScheme() ?? "light";
  const nc = getNeutralColors(colorScheme);
  const accent = nc.todayAccent;
  const { user, firebaseUser, signOut, refreshUser } = useAuth();
  const deletionAuthMethod = getDeletionAuthMethod(firebaseUser);
  const isPasswordUser = deletionAuthMethod === "password";
  const { activeChild, children, hiddenChildrenIds } = useBaby();
  const hiddenPhotoIds = useHiddenPhotos();
  const { preference: themePreference, darkAtNight } = useThemePreference();
  const router = useRouter();
  const { push: guardedPush } = useGuardedNavigation();
  const { delete: deleteParam } = useLocalSearchParams();
  const hiddenChildrenCount = hiddenChildrenIds.length;
  const hasHiddenChildren = hiddenChildrenCount > 0;
  const appVersion = Constants.expoConfig?.version ?? "inconnue";
  const [languagePreference, setLanguagePreference] = useState("fr");
  const [modalConfig, setModalConfig] = useState({
    visible: false,
    title: "",
    message: "",
  });
  const [showDeleteExportModal, setShowDeleteExportModal] = useState(false);
  const [showWithdrawConsentModal, setShowWithdrawConsentModal] = useState(false);
  const [isWithdrawingConsent, setIsWithdrawingConsent] = useState(false);
  const deleteParamHandledRef = useRef(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(false);
  const [biometricLabel, setBiometricLabel] = useState("Biométrie");
  const [isBiometricUpdating, setIsBiometricUpdating] = useState(false);
  const [isCancellingDeletion, setIsCancellingDeletion] = useState(false);
  const [isOwnerOfAny, setIsOwnerOfAny] = useState(false);
  // Owner-only entries (profils enfants, demandes de suppression) wait for this check.
  const [ownershipLoading, setOwnershipLoading] = useState(true);
  const [pendingDeletionRequests, setPendingDeletionRequests] = useState(0);
  const navigation = useNavigation();

  // Check biometric availability on mount
  useEffect(() => {
    (async () => {
      const available = await isBiometricAvailable();
      setBiometricAvailable(available);
      if (available) {
        const [enabled, type] = await Promise.all([
          isBiometricEnabled(),
          getBiometricType(),
        ]);
        setBiometricEnabled(enabled);
        setBiometricLabel(type);
      }
    })();
  }, []);

  const pendingDeletionDate = getPendingDeletionDateFromUser(user);
  const formattedPendingDeletionDate = useMemo(
    () => formatPendingDeletionDate(pendingDeletionDate),
    [pendingDeletionDate],
  );

  // Check if user is owner of at least one child (via access sub-collection)
  useEffect(() => {
    if (!user?.uid || children.length === 0) {
      setIsOwnerOfAny(false);
      setOwnershipLoading(false);
      return;
    }
    let mounted = true;
    setOwnershipLoading(true);
    (async () => {
      try {
        for (const child of children) {
          const accessSnap = await getAccessDoc(child.id, user.uid);
          if (accessSnap.exists() && accessSnap.data()?.role === "owner") {
            if (mounted) setIsOwnerOfAny(true);
            return;
          }
        }
        if (mounted) setIsOwnerOfAny(false);
      } catch {
        if (mounted) setIsOwnerOfAny(false);
      } finally {
        if (mounted) setOwnershipLoading(false);
      }
    })();
    return () => { mounted = false; };
  }, [user?.uid, children]);

  // Listen for pending deletion requests where user is an owner
  useEffect(() => {
    if (!user?.uid) {
      setPendingDeletionRequests(0);
      return;
    }

    const unsubscribe = listenToOwnerDeletionRequests(
      user.uid,
      (snapshot) => {
        const count = snapshot.docs.filter((d) => {
          const status = d.data().status;
          return status !== "cancelled";
        }).length;
        setPendingDeletionRequests(count);
      },
      () => setPendingDeletionRequests(0)
    );

    return () => unsubscribe();
  }, [user?.uid]);

  // Header right: home shortcut (baby home if activeChild, child picker otherwise)
  useLayoutEffect(() => {
    navigation.setOptions({
      headerStyle: { backgroundColor: nc.background },
      headerTintColor: nc.textStrong,
      headerTitleStyle: { color: nc.textStrong },
      headerRight: () => (
        <TouchableOpacity
          onPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            if (activeChild) {
              router.replace("/baby/home");
            } else {
              router.replace("/child-picker");
            }
          }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          style={{ marginRight: 16 }}
          accessibilityRole="button"
          accessibilityLabel={
            activeChild
              ? `Accueil de ${activeChild.name}`
              : "Retour à l'accueil"
          }
          accessibilityHint="Retourner à l'accueil"
        >
          <FontAwesome
            name="house"
            size={20}
            color={accent}
          />
        </TouchableOpacity>
      ),
    });
  }, [accent, activeChild, navigation, nc.background, nc.textStrong, router]);

  useEffect(() => {
    if (!user) {
      setLanguagePreference("fr");
      return;
    }

    const unsubscribe = listenToUserPreferencesDoc(
      user.uid,
      (snapshot) => {
        if (snapshot.exists()) {
          const data = snapshot.data();
          setLanguagePreference(data.language || "fr");
        } else {
          setLanguagePreference("fr");
        }
      },
      (error) => {
        console.error("Erreur lors de l'écoute des préférences:", error);
        setLanguagePreference("fr");
      },
    );

    return () => unsubscribe();
  }, [user]);

  const { start: startDeletionFlow, modals: deletionModals } =
    useAccountDeletionFlow({
      backgroundCard: nc.backgroundCard,
      textStrong: nc.textStrong,
      textLight: nc.textLight,
      borderLight: nc.borderLight,
      error: nc.error,
      white: nc.white,
      accent,
    });

  useEffect(() => {
    if (deleteParam === "1" && !deleteParamHandledRef.current) {
      deleteParamHandledRef.current = true;
      startDeletionFlow();
      router.setParams({ delete: undefined });
    }
  }, [deleteParam, router, startDeletionFlow]);

  const performConsentWithdrawal = useCallback(async () => {
    if (isWithdrawingConsent) return;
    setIsWithdrawingConsent(true);
    try {
      // Server records the withdrawal and resets the local consent cache.
      await withdrawHealthConsent();
      // Plus de données de santé hors de l'app : widget vidé tout de suite sur
      // ce téléphone (le serveur l'efface aussi sur les autres appareils).
      clearNowWidget({ suspend: true });
      // Rappels déjà planifiés sur ce téléphone (suivi et examens) : annulés aussi.
      await Promise.all([
        cancelAllReminders().catch((e) =>
          captureServiceError(e, { service: "healthConsent", operation: "cancelReminders" }),
        ),
        cancelAllExamReminders().catch((e) =>
          captureServiceError(e, { service: "healthConsent", operation: "cancelExamReminders" }),
        ),
      ]);
      setShowWithdrawConsentModal(false);
      router.replace("/boot");
    } catch (error) {
      captureServiceError(error, { service: "healthConsent", operation: "withdraw" });
      setShowWithdrawConsentModal(false);
      setModalConfig({
        visible: true,
        title: "Erreur",
        message: isUnauthenticatedError(error)
          ? "Vérification de l'application impossible pour le moment. Réessayez dans un instant."
          : "Impossible de retirer votre consentement pour le moment. Vérifiez votre connexion puis réessayez.",
      });
    } finally {
      setIsWithdrawingConsent(false);
    }
  }, [isWithdrawingConsent, router]);

  const handleBiometricToggle = useCallback(
    async (value: boolean) => {
      if (isBiometricUpdating) return;

      setIsBiometricUpdating(true);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);

      try {
        if (value) {
          if (!user?.uid) {
            throw new Error("Utilisateur non authentifié");
          }
          await enableBiometric(user.uid);
          setBiometricEnabled(true);
        } else {
          await disableBiometric();
          setBiometricEnabled(false);
        }
      } catch {
        setModalConfig({
          visible: true,
          title: "Erreur",
          message: value
            ? `Impossible d'activer ${biometricLabel}.`
            : `Impossible de désactiver ${biometricLabel}.`,
        });
      } finally {
        setIsBiometricUpdating(false);
      }
    },
    [biometricLabel, isBiometricUpdating, user?.uid],
  );

  const accountSettings: SettingItem[] = useMemo(
    () => [
      {
        id: "profile",
        icon: "person-outline",
        label: "Profil",
        description: "Modifier vos informations personnelles",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          guardedPush("/settings/profile");
        },
      },
      // Password change only makes sense for e-mail/password accounts.
      ...(isPasswordUser
        ? ([
            {
              id: "password",
              icon: "lock-closed-outline",
              label: "Mot de passe",
              description: "Changer votre mot de passe",
              onPress: () => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                guardedPush("/settings/password");
              },
            },
          ] as SettingItem[])
        : []),
      {
        id: "premium",
        icon: "diamond-outline",
        label: "Premium",
        description: "Gérer votre abonnement",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          guardedPush("/settings/premium");
        },
      },
      ...(biometricAvailable
        ? [
            {
              id: "biometric",
              icon: (biometricLabel === "Face ID"
                ? "scan-outline"
                : "finger-print-outline") as keyof typeof Ionicons.glyphMap,
              label: biometricLabel,
              description: biometricEnabled
                ? "Verrou actif à l'ouverture de l'app"
                : "Verrouiller l'app avec ce capteur",
              switchValue: biometricEnabled,
              onSwitchChange: handleBiometricToggle,
              showChevron: false,
              onPress: () => handleBiometricToggle(!biometricEnabled),
              disabled: isBiometricUpdating,
              accessibilityLabel: biometricLabel,
              accessibilityHint: isBiometricUpdating
                ? "Mise à jour en cours"
                : "Active ou désactive le verrou biométrique de l'app",
            },
          ]
        : []),
    ],
    [
      guardedPush,
      isPasswordUser,
      biometricAvailable,
      biometricEnabled,
      biometricLabel,
      handleBiometricToggle,
      isBiometricUpdating,
    ],
  );

  const familySettings: SettingItem[] = useMemo(
    () => [
      ...(isOwnerOfAny
        ? [
            {
              id: "edit-child",
              icon: "create-outline" as keyof typeof Ionicons.glyphMap,
              label: "Profils enfants",
              description: "Modifier le nom de vos enfants ou les supprimer",
              onPress: () => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                guardedPush("/settings/edit-child");
              },
            },
          ]
        : []),
      {
        id: "join-child",
        icon: "person-add-outline",
        // Ouvre la saisie d'un code / d'une invitation, pas la création d'un
        // enfant : « Ajouter un enfant » reste réservé à la création (P2-9).
        label: "Rejoindre un suivi (code ou invitation)",
        description: "Suivre un enfant déjà créé par un proche",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          guardedPush("/settings/join-child");
        },
      },
      ...(isOwnerOfAny && pendingDeletionRequests > 0
        ? [
            {
              id: "deletion-requests",
              icon: "alert-circle-outline" as keyof typeof Ionicons.glyphMap,
              label: "Demandes de suppression",
              value: `${pendingDeletionRequests}`,
              description: "Consulter les demandes en cours",
              color: nc.error,
              onPress: () => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                guardedPush("/settings/deletion-requests");
              },
            },
          ]
        : []),
      ...(hasHiddenChildren
        ? [
            {
              id: "hidden-children",
              icon: "eye-off-outline" as keyof typeof Ionicons.glyphMap,
              label: "Enfants masqués",
              value: `${hiddenChildrenCount}`,
              description: "Gérer les enfants masqués",
              onPress: () => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                guardedPush("/settings/hidden-children");
              },
            },
          ]
        : []),
      ...(hiddenPhotoIds.size > 0
        ? [
            {
              id: "hidden-photos",
              icon: "eye-off-outline" as keyof typeof Ionicons.glyphMap,
              label: "Photos masquées",
              value: `${hiddenPhotoIds.size}`,
              description: "Gérer les photos masquées",
              onPress: () => {
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                guardedPush("/settings/hidden-photos");
              },
            },
          ]
        : []),
    ],
    [
      guardedPush,
      isOwnerOfAny,
      pendingDeletionRequests,
      nc.error,
      hasHiddenChildren,
      hiddenChildrenCount,
      hiddenPhotoIds.size,
    ],
  );

  const preferencesSettings: SettingItem[] = useMemo(
    () => [
      {
        id: "notifications",
        icon: "notifications-outline",
        label: "Notifications",
        description: "Gérer les notifications",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          guardedPush("/settings/notifications");
        },
      },
      {
        id: "theme",
        icon: "moon-outline",
        label: "Thème",
        value: themeSummaryLabel(themePreference, darkAtNight),
        onPress: () => {
          guardedPush("/settings/theme");
        },
      },
      {
        id: "widget",
        icon: "apps-outline",
        label: "Widget",
        description: "Ajouter « Bébé maintenant » à l'écran d'accueil",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          guardedPush("/settings/widget");
        },
      },
      {
        id: "export",
        icon: "cloud-download-outline",
        label: "Export",
        description: "Télécharger vos données",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          guardedPush("/settings/export");
        },
      },
    ],
    [guardedPush, themePreference, darkAtNight],
  );

  const informationSettings: SettingItem[] = useMemo(
    () => [
      {
        id: "privacy",
        icon: "shield-outline",
        label: "Confidentialité",
        description: "Politique de confidentialité",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          guardedPush("/settings/privacy");
        },
      },
      {
        id: "withdraw-consent",
        icon: "hand-left-outline",
        label: "Retirer mon consentement aux données de santé",
        description: "Vous devrez accepter à nouveau pour utiliser l'application",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setShowWithdrawConsentModal(true);
        },
      },
      {
        id: "terms",
        icon: "document-text-outline",
        label: "Conditions d'utilisation",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          guardedPush("/settings/terms");
        },
      },
      {
        id: "help",
        icon: "help-circle-outline",
        label: "Aide & Support",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          guardedPush("/settings/help");
        },
      },
    ],
    [guardedPush],
  );

  const dangerSettings: SettingItem[] = useMemo(
    () => [
      {
        id: "delete",
        icon: "trash-outline",
        label: "Supprimer le compte",
        description: "Cette action est irréversible",
        onPress: () => {
          Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setShowDeleteExportModal(true);
        },
        color: nc.error,
      },
    ],
    [nc.error],
  );

  const renderSettingItem = useCallback(
    (item: SettingItem) => {
      const isDisabled = !!item.disabled;
      const showChevron = item.showChevron ?? !isDisabled;
      const isSwitchItem = item.switchValue !== undefined;
      const handlePress = isSwitchItem
        ? () => item.onSwitchChange?.(!item.switchValue)
        : item.onPress;

      return (
        <TouchableOpacity
          key={item.id}
          style={[styles.settingItem, { borderBottomColor: nc.borderLight }]}
          onPress={handlePress}
          activeOpacity={isDisabled ? 1 : 0.7}
          disabled={isDisabled}
          accessibilityRole={isSwitchItem ? "switch" : "button"}
          accessibilityLabel={
            item.accessibilityLabel ||
            `${item.label}${
              isSwitchItem
                ? `, ${item.switchValue ? "activé" : "désactivé"}`
                : item.value
                  ? `, ${item.value}`
                  : ""
            }`
          }
          accessibilityHint={item.accessibilityHint || item.description}
          accessibilityState={{
            disabled: isDisabled,
            ...(isSwitchItem ? { checked: item.switchValue } : {}),
          }}
        >
          <View style={styles.settingItemLeft}>
            <View
              style={[
                styles.iconContainer,
                {
                  backgroundColor: getBackgroundTint(
                    item.color || accent,
                    0.08,
                  ),
                },
                isDisabled && { opacity: 0.35 },
              ]}
            >
              <Ionicons
                name={item.icon}
                size={22}
                color={item.color || accent}
              />
            </View>
            <View style={styles.settingTextContainer}>
              <Text
                style={[
                  styles.settingLabel,
                  // Libellé : error (3.8:1) réservé aux icônes → errorText pour le texte
                  {
                    color:
                      item.color === nc.error
                        ? nc.errorText
                        : item.color || nc.textStrong,
                  },
                  isDisabled && { opacity: 0.35 },
                ]}
              >
                {item.label}
              </Text>
              {item.description && (
                <Text
                  style={[
                    styles.settingDescription,
                    { color: nc.textLight },
                    isDisabled && { opacity: 0.35 },
                  ]}
                >
                  {item.description}
                </Text>
              )}
            </View>
          </View>
          <View style={styles.settingItemRight}>
            {isSwitchItem ? (
              <Switch
                value={item.switchValue}
                onValueChange={item.onSwitchChange}
                trackColor={{
                  false: nc.borderLight,
                  true: accent,
                }}
                disabled={isDisabled}
                pointerEvents="none"
                accessible={false}
              />
            ) : (
              <>
                {item.value ? (
                  <Text
                    style={[
                      styles.settingValue,
                      { color: nc.textLight },
                      isDisabled && { opacity: 0.35 },
                    ]}
                    numberOfLines={1}
                  >
                    {item.value}
                  </Text>
                ) : null}
                {item.tag ? (
                  <View
                    style={[
                      styles.tag,
                      { backgroundColor: nc.backgroundPressed },
                      isDisabled && { opacity: 0.35 },
                    ]}
                  >
                    <Text style={[styles.tagText, { color: nc.textLight }]}>
                      {item.tag}
                    </Text>
                  </View>
                ) : null}
                {showChevron ? (
                  <Ionicons
                    name="chevron-forward"
                    size={20}
                    color={nc.textMuted}
                    style={isDisabled && { opacity: 0.35 }}
                  />
                ) : null}
              </>
            )}
          </View>
        </TouchableOpacity>
      );
    },
    [accent, nc],
  );

  const renderSection = (title: string, items: SettingItem[], pendingItem = false) => (
    <View style={styles.section}>
      <Text
        style={[styles.sectionTitle, { color: nc.textLight }]}
        accessibilityRole="header"
      >
        {title}
      </Text>
      <View
        style={[styles.sectionContent, { backgroundColor: nc.backgroundCard }]}
      >
        {items.map(renderSettingItem)}
        {pendingItem && (
          <View
            style={styles.pendingItem}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Chargement"
          >
            <SkeletonBlock width="45%" height={14} />
            <SkeletonBlock width="75%" height={12} />
          </View>
        )}
      </View>
    </View>
  );

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: nc.background }]}
      edges={["bottom"]}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {renderSection("Compte", accountSettings)}
        {renderSection("Famille", familySettings, ownershipLoading)}
        {renderSection("Préférences", preferencesSettings)}
        {renderSection("Informations", informationSettings)}

        {pendingDeletionDate && (
          <View
            style={[
              styles.deletionBanner,
              { backgroundColor: nc.errorBg, borderColor: nc.error },
            ]}
            accessible={true}
            accessibilityRole="summary"
            accessibilityLabel={`Suppression programmée le ${formattedPendingDeletionDate}. Vos données seront définitivement supprimées à cette date.`}
          >
            <Ionicons name="warning-outline" size={20} color={nc.error} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={[styles.deletionBannerText, { color: nc.errorText }]}>
                Suppression programmée le{" "}
                {formattedPendingDeletionDate}
              </Text>
              <Text
                style={[styles.deletionBannerSubtext, { color: nc.textLight }]}
              >
                Vos données seront définitivement supprimées à cette date.
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.cancelDeletionButton, { borderColor: nc.error }]}
              onPress={async () => {
                setIsCancellingDeletion(true);
                try {
                  await cancelAccountDeletion();
                  await refreshUser();
                  setModalConfig({
                    visible: true,
                    title: "Annulation confirmée",
                    message: "La suppression de votre compte a été annulée.",
                  });
                } catch (error) {
                  setModalConfig({
                    visible: true,
                    title: "Erreur",
                    message: cancelDeletionErrorMessage(error),
                  });
                } finally {
                  setIsCancellingDeletion(false);
                }
              }}
              disabled={isCancellingDeletion}
              accessibilityRole="button"
              accessibilityLabel="Annuler la suppression programmée du compte"
              accessibilityHint="Supprime la demande de suppression en cours"
              accessibilityState={{
                disabled: isCancellingDeletion,
                busy: isCancellingDeletion,
              }}
            >
              <Text
                style={{ color: nc.errorText, fontWeight: "600", fontSize: 13 }}
              >
                {isCancellingDeletion ? "..." : "Annuler"}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {renderSection("Zone dangereuse", dangerSettings)}

        <View style={styles.footer}>
          <Text style={[styles.footerText, { color: nc.textLight }]}>
            SuiviBaby © 2026 TESFA
          </Text>
          <Text style={[styles.footerSubtext, { color: nc.textLight }]}>
            Version {appVersion}
          </Text>
        </View>
      </ScrollView>
      <InfoModal
        visible={modalConfig.visible}
        title={modalConfig.title}
        message={modalConfig.message}
        backgroundColor={nc.backgroundCard}
        textColor={nc.textStrong}
        onClose={() => setModalConfig((prev) => ({ ...prev, visible: false }))}
      />
      <ConfirmModal
        visible={showDeleteExportModal}
        title="Exporter vos données ?"
        message="Pour garder une copie, exportez vos données avant la suppression."
        confirmText="Exporter"
        cancelText="Supprimer"
        backgroundColor={nc.backgroundCard}
        textColor={nc.textStrong}
        confirmButtonColor={accent}
        confirmTextColor={colorScheme === "dark" ? nc.white : nc.backgroundCard}
        allowBackdropDismiss
        onDismiss={() => setShowDeleteExportModal(false)}
        onConfirm={() => {
          setShowDeleteExportModal(false);
          guardedPush("/settings/export?afterDelete=1");
        }}
        onCancel={() => {
          setShowDeleteExportModal(false);
          startDeletionFlow();
        }}
      />
      {deletionModals}
      <ConfirmModal
        visible={showWithdrawConsentModal}
        title="Retirer mon consentement"
        message="Sans votre consentement, l'application ne peut plus traiter les données de santé de votre enfant et vous ne pourrez plus l'utiliser. Vos données ne sont pas supprimées : pour cela, supprimez votre compte. Vous pourrez donner à nouveau votre consentement à tout moment."
        confirmText={isWithdrawingConsent ? "Retrait..." : "Retirer"}
        cancelText="Annuler"
        backgroundColor={nc.backgroundCard}
        textColor={nc.textStrong}
        confirmButtonColor={nc.destructive}
        confirmTextColor={nc.white}
        onConfirm={performConsentWithdrawal}
        onCancel={() => {
          if (isWithdrawingConsent) return;
          setShowWithdrawConsentModal(false);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  pendingItem: {
    padding: space.md,
    gap: space.xs,
  },
  container: {
    flex: 1,
  },
  scrollContent: {
    paddingVertical: space.md,
  },
  section: {
    marginBottom: space.xl,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: "600",
    paddingHorizontal: space.lg,
    marginBottom: space.xs,
  },
  sectionContent: {
    borderRadius: radius.md,
    marginHorizontal: space.md,
    overflow: "hidden",
  },
  settingItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    paddingHorizontal: space.md,
    borderBottomWidth: 1,
  },
  settingItemLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
  },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
    marginRight: space.sm,
  },
  settingTextContainer: {
    flex: 1,
  },
  settingLabel: {
    fontSize: 16,
    fontWeight: "500",
  },
  settingDescription: {
    fontSize: 13,
    marginTop: 2,
  },
  settingItemRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    maxWidth: 160,
  },
  settingValue: {
    fontSize: 14,
  },
  tag: {
    borderRadius: radius.md,
    paddingHorizontal: space.xs,
    paddingVertical: 3,
  },
  tagText: {
    fontSize: 12,
    fontWeight: "600",
    textTransform: "uppercase",
  },
  footer: {
    alignItems: "center",
    paddingVertical: space.xl,
  },
  footerText: {
    fontSize: 12,
  },
  footerSubtext: {
    fontSize: 12,
    marginTop: space.xxs,
  },
  deletionBanner: {
    flexDirection: "row",
    alignItems: "center",
    marginHorizontal: space.md,
    marginTop: space.xs,
    padding: 14,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  deletionBannerText: {
    fontSize: 14,
    fontWeight: "600",
  },
  deletionBannerSubtext: {
    fontSize: 12,
    marginTop: 2,
  },
  cancelDeletionButton: {
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: space.sm,
    paddingVertical: 6,
    marginLeft: space.xs,
  },
});
