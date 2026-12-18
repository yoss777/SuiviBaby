// components/suivibaby/events/EventIcon.tsx
// Icône d'un événement (EVENT_CONFIG : bibliothèque, nom, couleur), partagée
// par le journal (RecentEventsList) et la fenêtre de confirmation vocale.
import type { EventConfigItem } from "@/constants/dashboardConfig";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import FontAwesome from "@expo/vector-icons/FontAwesome6";
import React, { memo } from "react";

export const EventIcon = memo(function EventIcon({
  config,
  isSleep = false,
  sleepIconName = null,
  size = 14,
}: {
  config: EventConfigItem;
  isSleep?: boolean;
  sleepIconName?: string | null;
  /** 14 dans le journal ; l'icône de sommeil FontAwesome est 2 pt plus petite. */
  size?: number;
}) {
  if (isSleep && sleepIconName) {
    return <FontAwesome name={sleepIconName as any} size={size - 2} color={config.color} />;
  }

  if (config.icon.lib === "mci") {
    return (
      <MaterialCommunityIcons name={config.icon.name as any} size={size} color={config.color} />
    );
  }

  return <FontAwesome name={config.icon.name as any} size={size} color={config.color} />;
});
