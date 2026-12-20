import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useRef, useState } from "react";

import { captureServiceError } from "@/utils/errorReporting";

type History = { key: string | null; ids: Set<string> };

// Une fermeture vaut pour un seul parent et un seul enfant sur ce téléphone.
// Les anciens identifiants basés sur Date.now() ne désignent aucune mesure.
export function useDismissedInsights(uid?: string, childId?: string) {
  const key = uid && childId ? `@dismissed_insights:${uid}:${childId}` : null;
  const [history, setHistory] = useState<History | null>(null);
  const current = useRef<History | null>(null);

  useEffect(() => {
    let active = true;
    current.current = null;
    const load = async () => {
      let ids = new Set<string>();
      try {
        const raw = key && await AsyncStorage.getItem(key);
        const saved: unknown = raw ? JSON.parse(raw) : [];
        if (Array.isArray(saved)) ids = new Set(saved.filter((id) => typeof id === "string"));
      } catch {
        // En cas de lecture impossible, montrer les alertes.
      }
      if (!active) return;
      current.current = { key, ids };
      setHistory(current.current);
    };
    void load();
    return () => { active = false; };
  }, [key]);

  const dismiss = useCallback((id: string) => {
    const previous = current.current;
    if (!previous || previous.key !== key || previous.ids.has(id)) return;
    const ids = new Set(previous.ids).add(id);
    current.current = { key, ids };
    setHistory(current.current);
    if (key) {
      AsyncStorage.setItem(key, JSON.stringify([...ids])).catch((error) =>
        captureServiceError(error, { service: "home", operation: "dismissInsight" }),
      );
    }
  }, [key]);

  return { ids: history?.key === key ? history.ids : undefined, dismiss };
}
