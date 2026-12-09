// components/ui/CollapsingHeaderSectionList.tsx
//
// Liste à sections avec un en-tête qui se replie au défilement et une barre
// (« tabs ») qui reste collée en haut, au-dessus des en-têtes de jour collants.
//
// Remplace StickyHeaderSectionList (react-native-sticky-parallax-header 1.1.1,
// abandonnée depuis 2023, écrite pour Reanimated 2) avec exactement la même
// mise en page, mais sans ce qui faisait disparaître des lignes sous Fabric :
//  - aucune vue Reanimated autour de chaque cellule (CellRendererComponent) :
//    la liste garde son rendu de cellule natif (cause des lignes vides) ;
//  - les rappels de défilement (début, fin, inertie) ne sont plus remplacés
//    par des fonctions vides (contournement Reanimated 2 devenu inutile) ;
//  - le décalage de l'indicateur de rafraîchissement (Android) est posé sur
//    le RefreshControl lui-même : la liste ne le transmet pas.
//
// Pas de ref exposée : aucun appelant n'en a besoin aujourd'hui.
//
// Mise en page reprise telle quelle de la bibliothèque :
//  - en-tête + barre en position absolue, translateY = -min(défilement, hauteur
//    de l'en-tête), donc la barre se colle quand l'en-tête est replié ;
//  - la liste réserve la hauteur de la barre (paddingTop du style) et celle de
//    l'en-tête (paddingTop du contenu), d'où des en-têtes de jour collés sous
//    la barre.

import * as React from "react";
import {
  type LayoutChangeEvent,
  SectionList,
  type SectionListProps,
  type StyleProp,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";

// createAnimatedComponent perd les génériques de SectionList : on les rétablit
// au niveau du composant exporté.
const AnimatedSectionList = Animated.createAnimatedComponent(
  SectionList,
) as unknown as React.ComponentType<any>;

export type CollapsingHeaderSectionListProps<ItemT, SectionT> = Omit<
  SectionListProps<ItemT, SectionT>,
  "onScroll" | "CellRendererComponent"
> & {
  /** Contenu qui défile et se replie (titre, plage, calendrier…). */
  renderHeader?: () => React.ReactNode;
  /** Barre qui reste collée en haut une fois l'en-tête replié (filtres). */
  renderTabs?: () => React.ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
};

function numericPadding(
  style: StyleProp<ViewStyle>,
  key: "paddingTop" | "paddingBottom",
): number {
  const value = StyleSheet.flatten(style)?.[key];
  return typeof value === "number" ? value : 0;
}

export function CollapsingHeaderSectionList<ItemT, SectionT>(
  props: CollapsingHeaderSectionListProps<ItemT, SectionT>,
) {
  const {
    renderHeader,
    renderTabs,
    containerStyle,
    contentContainerStyle,
    style,
    scrollEventThrottle = 16,
    overScrollMode = "never",
    refreshControl,
    ...rest
  } = props;

  const [headerHeight, setHeaderHeight] = React.useState(0);
  const [tabsHeight, setTabsHeight] = React.useState(0);
  const scrollY = useSharedValue(0);

  const onHeaderLayout = React.useCallback((e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    setHeaderHeight((prev) => (prev === h ? prev : h));
  }, []);
  const onTabsLayout = React.useCallback((e: LayoutChangeEvent) => {
    const h = e.nativeEvent.layout.height;
    setTabsHeight((prev) => (prev === h ? prev : h));
  }, []);

  const scrollHandler = useAnimatedScrollHandler({
    onScroll: (e) => {
      scrollY.value = e.contentOffset.y;
    },
  });

  const headerAnimatedStyle = useAnimatedStyle(
    () => ({
      transform: [
        {
          translateY: interpolate(
            scrollY.value,
            [0, headerHeight],
            [0, -headerHeight],
            Extrapolation.CLAMP,
          ),
        },
      ],
    }),
    [headerHeight],
  );

  const contentPaddingTop = numericPadding(contentContainerStyle, "paddingTop");
  const contentPaddingBottom = numericPadding(contentContainerStyle, "paddingBottom");
  const listPaddingTop = numericPadding(style, "paddingTop");

  return (
    <View style={[styles.container, containerStyle]}>
      <Animated.View
        pointerEvents="box-none"
        style={[styles.header, headerAnimatedStyle]}
      >
        {renderHeader ? (
          <View pointerEvents="box-none" onLayout={onHeaderLayout}>
            {renderHeader()}
          </View>
        ) : null}
        {renderTabs ? (
          <View pointerEvents="box-none" onLayout={onTabsLayout}>
            {renderTabs()}
          </View>
        ) : null}
      </Animated.View>
      <AnimatedSectionList
        {...rest}
        contentContainerStyle={[
          contentContainerStyle,
          { paddingTop: headerHeight + contentPaddingTop },
          { paddingBottom: tabsHeight + contentPaddingBottom },
        ]}
        onScroll={scrollHandler}
        overScrollMode={overScrollMode}
        refreshControl={
          refreshControl
            ? React.cloneElement(refreshControl, {
                progressViewOffset: headerHeight,
              })
            : undefined
        }
        scrollEventThrottle={scrollEventThrottle}
        style={[style, { paddingTop: tabsHeight + listPaddingTop }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { alignSelf: "stretch", flex: 1, overflow: "hidden" },
  header: { position: "absolute", left: 0, right: 0, zIndex: 999 },
});
