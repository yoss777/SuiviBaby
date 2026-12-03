// components/ui/DateTimePickerRow.tsx
// Reusable row: label left, date/time value right, tap to open picker

import { radius, space } from "@/constants/tokens";
import { getNeutralColors } from "@/constants/dashboardColors";
import { Colors } from "@/constants/theme";
import FontAwesome6 from "@expo/vector-icons/FontAwesome6";
import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useRef, useState } from "react";
import {
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useFormScroll } from "./FormScrollContext";

interface DateTimePickerRowProps {
  label: string;
  value: Date;
  mode: "date" | "time";
  colorScheme: "light" | "dark";
  disabled?: boolean;
  onChange: (date: Date) => void;
  onPickerToggle?: (visible: boolean) => void;
  /**
   * Valeur validée (OK sur iOS, choix sur Android). Sur iOS, appelé une fois
   * la roulette réellement fermée : une alerte ouverte pendant que la
   * roulette est présentée n'est jamais affichée par iOS et bloque toutes
   * les fenêtres suivantes.
   */
  onCommit?: (date: Date) => void;
  minimumDate?: Date;
  /** Affiche l'année (dates qui peuvent remonter à plusieurs années). */
  showYear?: boolean;
  maximumDate?: Date;
  icon?: string; // FontAwesome6 icon name (optional, shown before label)
  valueStyle?: "normal" | "small"; // "small" for date display, "normal" for time
  accessibilityLabel?: string;
  accessibilityHint?: string;
}

const formatDate = (date: Date, showYear = false) =>
  date.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(showYear ? { year: "numeric" as const } : {}),
  });

const formatTime = (date: Date) =>
  date.toLocaleTimeString("fr-FR", {
    hour: "2-digit",
    minute: "2-digit",
  });

const isSameDateTime = (a: Date, b: Date) => a.getTime() === b.getTime();

export const DateTimePickerRow = memo(function DateTimePickerRow({
  label,
  value,
  mode,
  colorScheme,
  disabled = false,
  onChange,
  onCommit,
  minimumDate,
  showYear = false,
  maximumDate,
  icon,
  valueStyle = mode === "date" ? "small" : "normal",
  accessibilityLabel: a11yLabel,
  accessibilityHint: a11yHint,
}: DateTimePickerRowProps) {
  const nc = getNeutralColors(colorScheme);
  const formScroll = useFormScroll();
  const [showPicker, setShowPicker] = useState(false);
  // On iOS spinner, keep a controlled temporary value until user confirms.
  const [pendingValue, setPendingValue] = useState(value);
  const pendingValueRef = useRef(value);
  const openValueRef = useRef(value);

  const handleOpen = useCallback(() => {
    if (disabled) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    openValueRef.current = value;
    pendingValueRef.current = value;
    setPendingValue(value);
    setShowPicker(true);
  }, [disabled, value]);

  // Android: onChange fires once on confirm, dismiss fires with no date
  const handleChangeAndroid = useCallback(
    (_: unknown, date?: Date) => {
      setShowPicker(false);
      if (date) {
        onChange(date);
        onCommit?.(date);
      }
    },
    [onChange, onCommit],
  );

  // iOS spinner: onChange fires on every scroll tick. Update the form live
  // so the displayed value cannot appear stuck behind the sheet re-render.
  const handleChangeIOS = useCallback(
    (_: unknown, date?: Date) => {
      if (!date) return;
      pendingValueRef.current = date;
      setPendingValue(date);
      onChange(date);
    },
    [onChange],
  );

  // Valeur validée en attente de la fermeture effective de la roulette.
  const commitRef = useRef<Date | null>(null);
  const commitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushCommit = useCallback(() => {
    if (commitTimerRef.current) {
      clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    const committed = commitRef.current;
    commitRef.current = null;
    if (committed) onCommit?.(committed);
  }, [onCommit]);
  useEffect(
    () => () => {
      if (commitTimerRef.current) clearTimeout(commitTimerRef.current);
    },
    [],
  );

  const handleConfirmIOS = useCallback(() => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setShowPicker(false);
    if (!isSameDateTime(pendingValueRef.current, value)) {
      onChange(pendingValueRef.current);
    }
    if (onCommit) {
      commitRef.current = pendingValueRef.current;
      // onDismiss du Modal le déclenche ; filet si l'événement ne vient pas.
      commitTimerRef.current = setTimeout(flushCommit, 800);
    }
  }, [onChange, onCommit, flushCommit, value]);

  const handleCancelIOS = useCallback(() => {
    pendingValueRef.current = openValueRef.current;
    setPendingValue(openValueRef.current);
    setShowPicker(false);
    if (!isSameDateTime(openValueRef.current, value)) {
      onChange(openValueRef.current);
    }
  }, [onChange, value]);

  useEffect(() => {
    if (Platform.OS === "ios") {
      formScroll?.setScrollEnabled(!showPicker);

      if (showPicker) {
        const timer = setTimeout(() => {
          formScroll?.scrollToEnd();
        }, 80);
        return () => clearTimeout(timer);
      }
    }
  }, [formScroll, showPicker]);

  useEffect(() => {
    return () => {
      if (Platform.OS === "ios") {
        formScroll?.setScrollEnabled(true);
      }
    };
  }, [formScroll]);

  const isIOS = Platform.OS === "ios";
  const displayValue =
    mode === "date" ? formatDate(value, showYear) : formatTime(value);

  return (
    <>
      <TouchableOpacity
        style={[
          styles.row,
          { borderColor: nc.border, backgroundColor: nc.background },
        ]}
        onPress={handleOpen}
        disabled={disabled}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={a11yLabel ?? label}
        // La valeur formatée est annoncée (« lundi 3 novembre ») et non
        // seulement l'action : le lecteur d'écran lit libellé, rôle puis valeur.
        accessibilityValue={{ text: displayValue }}
        accessibilityHint={
          a11yHint ??
          `Ouvre le sélecteur ${mode === "date" ? "de date" : "d'heure"}`
        }
        accessibilityState={{ disabled }}
      >
        {icon && (
          <FontAwesome6
            name={icon}
            size={14}
            color={nc.textMuted}
          />
        )}
        <Text style={[styles.label, { color: nc.textLight }]}>
          {label}
        </Text>
        <Text
          style={[
            styles.value,
            { color: nc.textStrong },
            valueStyle === "small" && styles.valueSmall,
          ]}
        >
          {displayValue}
        </Text>
      </TouchableOpacity>

      {showPicker && !isIOS && (
        <View style={styles.pickerContainer}>
          <DateTimePicker
            value={value}
            mode={mode}
            is24Hour={mode === "time"}
            display="default"
            themeVariant={colorScheme}
            minimumDate={minimumDate}
            maximumDate={maximumDate}
            onChange={handleChangeAndroid}
          />
        </View>
      )}

      {isIOS && (
        <Modal
          visible={showPicker}
          transparent
          animationType="fade"
          onRequestClose={handleCancelIOS}
          onDismiss={flushCommit}
        >
          <Pressable style={styles.iosModalOverlay} onPress={handleCancelIOS}>
            <Pressable
              style={[styles.iosModalCard, { backgroundColor: nc.backgroundCard }]}
              onPress={(event) => event.stopPropagation()}
            >
              <View style={[styles.pickerToolbar, { borderColor: nc.border }]}>
                <TouchableOpacity
                  style={styles.toolbarTarget}
                  onPress={handleCancelIOS}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel="Annuler"
                >
                  <Text style={[styles.toolbarButton, { color: nc.textLight }]}>
                    Annuler
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.toolbarTarget}
                  onPress={handleConfirmIOS}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                  accessibilityRole="button"
                  accessibilityLabel="OK" // = libellé visible (WCAG 2.5.3)
                >
                  <Text
                    style={[
                      styles.toolbarButton,
                      styles.toolbarConfirm,
                      { color: Colors[colorScheme].tint },
                    ]}
                  >
                    OK
                  </Text>
                </TouchableOpacity>
              </View>
              <DateTimePicker
                value={pendingValue}
                mode={mode}
                is24Hour={mode === "time"}
                display="spinner"
                themeVariant={colorScheme}
                minimumDate={minimumDate}
                maximumDate={maximumDate}
                onChange={handleChangeIOS}
                style={styles.pickerIOS}
              />
            </Pressable>
          </Pressable>
        </Modal>
      )}
    </>
  );
});

const styles = StyleSheet.create({
  row: {
    minHeight: 44,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: 10,
    borderWidth: 1,
    marginBottom: 6,
    gap: space.xs,
  },
  label: {
    fontSize: 14,
    fontWeight: "500",
    flex: 1,
  },
  value: {
    fontSize: 18,
    fontWeight: "700",
  },
  valueSmall: {
    fontSize: 15,
    fontWeight: "500",
  },
  pickerContainer: {
    alignItems: "stretch",
    width: "100%",
  },
  iosModalOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.35)",
  },
  iosModalCard: {
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    overflow: "hidden",
    paddingBottom: space.lg,
  },
  pickerIOS: {
    alignSelf: "center",
    width: "100%",
  },
  pickerToolbar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: space.md,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  toolbarTarget: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: "center",
  },
  toolbarButton: {
    fontSize: 16,
    fontWeight: "500",
  },
  toolbarConfirm: {
    fontWeight: "700",
  },
});
