// Réglage « Rappel des examens » partagé : réactivé dans les réglages, l'accueil
// le voit tout de suite (sans relance de l'app).
import { act, renderHook } from "@testing-library/react-native";

import {
  getExamRemindersSetting,
  setExamRemindersSetting,
  useExamRemindersSetting,
} from "@/services/examReminderSettingStore";

afterEach(() => setExamRemindersSetting(null));

describe("examReminderSettingStore", () => {
  it("coupé puis réactivé : chaque changement est vu par l'accueil", () => {
    const { result } = renderHook(() => useExamRemindersSetting());
    expect(result.current).toBeNull();
    act(() => setExamRemindersSetting(true));
    expect(result.current).toBe(true);
    act(() => setExamRemindersSetting(false));
    expect(result.current).toBe(false);
    act(() => setExamRemindersSetting(true));
    expect(result.current).toBe(true);
  });

  it("déconnexion : remis à « non lu »", () => {
    setExamRemindersSetting(true);
    setExamRemindersSetting(null);
    expect(getExamRemindersSetting()).toBeNull();
  });
});
