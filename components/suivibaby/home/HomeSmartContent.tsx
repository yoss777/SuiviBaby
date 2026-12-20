// components/suivibaby/home/HomeSmartContent.tsx
//
// "Insights + correlations + upcoming milestones" block under the daily
// summary on the home tab. Three lists rendered conditionally:
//   - data-driven insights filtered by the user's dismissed-set
//   - cross-data correlations filtered by the same dismissed-set
//   - the next milestones banner (carousel)
//
// Pure presentational layer: no Firestore, no listeners, no state of
// its own. The orchestration component owns dismissedInsightIds /
// smartContent / activeChild and just hands them in.
//
// Extracted from home.tsx (S3-T1d).

import {
  InsightCard,
  MilestoneTimelineCard,
} from "@/components/suivibaby/dashboard";
import type { useSmartContent } from "@/hooks/useSmartContent";
import { getAgeInWeeks, type BirthDateInput } from "@/utils/ageUtils";
import React from "react";
import { View } from "react-native";

type SmartContent = ReturnType<typeof useSmartContent>;

interface StaggeredCardProps {
  children: React.ReactNode;
}

interface HomeSmartContentProps {
  smartContent: SmartContent;
  /** Pendant la lecture locale, seules les alertes non masquables sont affichées. */
  dismissedInsightIds?: ReadonlySet<string>;
  hasAnyTodayData: boolean;
  activeChildBirthDate: BirthDateInput;
  onOpenInsightTip: (tipId: string) => void;
  /** InsightCard.onDismiss receives insight.id, not the whole insight. */
  onDismissInsight: (insightId: string) => void;
  onShowMilestonesModal: () => void;
  colorScheme: "light" | "dark";
  StaggeredCard: React.ComponentType<StaggeredCardProps>;
}

export function HomeSmartContent({
  smartContent,
  dismissedInsightIds,
  hasAnyTodayData,
  activeChildBirthDate,
  onOpenInsightTip,
  onDismissInsight,
  onShowMilestonesModal,
  colorScheme,
  StaggeredCard,
}: HomeSmartContentProps) {
  return (
    <View style={{ paddingHorizontal: 20, gap: 12, marginBottom: 12 }}>
      {/* Data-driven insights */}
      {/* Les alertes santé non masquables (dismissible === false) s'affichent
          même sans donnée aujourd'hui et n'ont ni croix ni balayage. */}
      {smartContent.insights
          .filter((ins) =>
            ins.dismissible === false
              ? true
              : hasAnyTodayData && dismissedInsightIds && !dismissedInsightIds.has(ins.id),
          )
          .map((insight) => (
            <StaggeredCard key={insight.id}>
              <InsightCard
                insight={insight}
                onDismiss={insight.dismissible === false ? undefined : onDismissInsight}
                onLearnMore={(ins) => {
                  if (ins.relatedTipId) {
                    onOpenInsightTip(ins.relatedTipId);
                  }
                }}
                colorScheme={colorScheme}
              />
            </StaggeredCard>
          ))}

      {/* Cross-data correlations */}
      {hasAnyTodayData && dismissedInsightIds &&
        smartContent.correlations
          .filter((corr) => !dismissedInsightIds.has(corr.id))
          .map((corr) => (
            <StaggeredCard key={corr.id}>
              <InsightCard
                insight={corr}
                onDismiss={onDismissInsight}
                colorScheme={colorScheme}
              />
            </StaggeredCard>
          ))}

      {/* Upcoming milestones */}
      {smartContent.upcomingMilestones.length > 0 && (
        <StaggeredCard>
          <MilestoneTimelineCard
            milestones={smartContent.upcomingMilestones}
            ageWeeks={activeChildBirthDate ? getAgeInWeeks(activeChildBirthDate) : 0}
            onViewAll={onShowMilestonesModal}
            colorScheme={colorScheme}
          />
        </StaggeredCard>
      )}
    </View>
  );
}
