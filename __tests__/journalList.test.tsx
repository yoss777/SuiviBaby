// Journal : lignes qui disparaissaient jusqu'au défilement suivant.
//  - la liste maison ne remplace plus le conteneur natif des cellules ;
//  - elle réserve la place de l'en-tête et de la barre de filtres (même mise
//    en page que l'ancienne bibliothèque) ;
//  - la jonction des deux tranches de l'écouteur est dédoublonnée et une
//    lecture serveur ponctuelle est répartie entre les deux tranches.
import { fireEvent, render } from "@testing-library/react-native";
import React from "react";
import { RefreshControl, SectionList, StyleSheet, Text } from "react-native";
import { CollapsingHeaderSectionList } from "@/components/ui/CollapsingHeaderSectionList";
import { combineSlices, splitSlices, windowStart } from "@/utils/chronoWindow";

// Reanimated n'a pas de moteur natif sous Jest : on garde la vraie
// SectionList (createAnimatedComponent renvoie le composant tel quel) et on
// capture la fonction de style animé pour vérifier le repli de l'en-tête.
let mockLastStyleFn: (() => any) | null = null;
beforeEach(() => {
  mockLastStyleFn = null;
});
jest.mock("react-native-reanimated", () => {
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: { View, createAnimatedComponent: (c: unknown) => c },
    Extrapolation: { CLAMP: "clamp" },
    interpolate: (v: number, input: number[], output: number[], extrapolation?: string) => {
      const [i0, i1] = input;
      const [o0, o1] = output;
      if (i1 === i0) return o0;
      let t = (v - i0) / (i1 - i0);
      if (extrapolation === "clamp") t = Math.min(1, Math.max(0, t));
      return o0 + t * (o1 - o0);
    },
    useSharedValue: (value: unknown) => {
      const ref = require("react").useRef({ value });
      return ref.current;
    },
    useAnimatedScrollHandler: (h: { onScroll: (e: any) => void }) => (e: any) =>
      h.onScroll(e.nativeEvent),
    useAnimatedStyle: (fn: () => any) => {
      mockLastStyleFn = fn;
      return fn();
    },
  };
});

type Row = { id: string; label: string };

const sections = [
  { title: "Aujourd'hui", data: [{ id: "a", label: "Tétée" }, { id: "b", label: "Couche" }] },
  { title: "Hier", data: [{ id: "c", label: "Sommeil" }] },
];

function renderList(extra: Record<string, unknown> = {}) {
  return render(
    <CollapsingHeaderSectionList<Row, { title: string }>
      sections={sections}
      keyExtractor={(item) => item.id}
      renderItem={({ item }) => <Text>{item.label}</Text>}
      renderSectionHeader={({ section }) => <Text>{section.title}</Text>}
      stickySectionHeadersEnabled
      renderHeader={() => <Text testID="header">Chronologie</Text>}
      renderTabs={() => <Text testID="tabs">Filtres</Text>}
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 10 }}
      style={{ paddingTop: 2 }}
      {...extra}
    />,
  );
}

function layout(height: number) {
  return { nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } };
}

describe("CollapsingHeaderSectionList", () => {
  it("affiche en-tête, barre, en-têtes de jour et lignes", () => {
    const screen = renderList();
    expect(screen.getByTestId("header")).toBeTruthy();
    expect(screen.getByTestId("tabs")).toBeTruthy();
    for (const t of ["Aujourd'hui", "Hier", "Tétée", "Couche", "Sommeil"]) {
      expect(screen.getByText(t)).toBeTruthy();
    }
  });

  it("ne remplace pas le conteneur natif des cellules", () => {
    const screen = renderList();
    const list = screen.UNSAFE_getByType(SectionList);
    expect(list.props.CellRendererComponent).toBeUndefined();
    // Les rappels de défilement ne sont plus neutralisés.
    expect(list.props.onScrollBeginDrag).toBeUndefined();
    expect(list.props.onMomentumScrollEnd).toBeUndefined();
  });

  it("réserve la hauteur mesurée de l'en-tête et de la barre", () => {
    const screen = renderList();
    fireEvent(screen.getByTestId("header").parent!, "layout", layout(120));
    fireEvent(screen.getByTestId("tabs").parent!, "layout", layout(56));
    const list = screen.UNSAFE_getByType(SectionList);
    const content = StyleSheet.flatten(list.props.contentContainerStyle);
    expect(content.paddingTop).toBe(120 + 4);
    expect(content.paddingBottom).toBe(56 + 10);
    expect(StyleSheet.flatten(list.props.style).paddingTop).toBe(56 + 2);
  });

  it("décale l'indicateur de rafraîchissement sous l'en-tête (Android)", () => {
    const screen = renderList({
      refreshControl: <RefreshControl refreshing={false} onRefresh={() => {}} />,
    });
    fireEvent(screen.getByTestId("header").parent!, "layout", layout(120));
    const list = screen.UNSAFE_getByType(SectionList);
    expect(list.props.refreshControl.props.progressViewOffset).toBe(120);
    expect(list.props.refreshControl.props.refreshing).toBe(false);
  });

  it("replie l'en-tête au défilement puis le bloque (la barre reste collée)", () => {
    const screen = renderList();
    fireEvent(screen.getByTestId("header").parent!, "layout", layout(120));
    const list = screen.UNSAFE_getByType(SectionList);
    const ty = () => mockLastStyleFn!().transform[0].translateY;
    expect(ty()).toBe(0);
    fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 60 } } });
    expect(ty()).toBe(-60);
    fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 900 } } });
    expect(ty()).toBe(-120);
  });

  it("garde les réglages de défilement de l'ancienne liste", () => {
    const list = renderList().UNSAFE_getByType(SectionList);
    expect(list.props.scrollEventThrottle).toBe(16);
    expect(list.props.overScrollMode).toBe("never");
    expect(list.props.stickySectionHeadersEnabled).toBe(true);
  });
});

describe("tranches du journal", () => {
  const e = (id: string, day: number) => ({ id, date: new Date(2026, 11, day, 12) });

  it("dédoublonne par id, la tranche récente l'emporte", () => {
    const recent = [{ ...e("x", 9), v: "récent" }, e("y", 8)];
    const older = [{ ...e("x", 9), v: "ancien" }, e("z", 1)];
    const out = combineSlices(recent, older);
    expect(out.map((o) => o.id)).toEqual(["x", "y", "z"]);
    expect((out[0] as any).v).toBe("récent");
  });

  it("garde la tranche récente quand l'ancienne est vide (sans copie partagée)", () => {
    const recent = [e("a", 9)];
    const out = combineSlices(recent, []);
    expect(out).toEqual(recent);
    expect(out).not.toBe(recent);
  });

  it("répartit une lecture serveur selon le début de la fenêtre écoutée", () => {
    const from = new Date(2026, 11, 9, 15);
    const liveStart = windowStart(14, from); // 26/11 à minuit
    const events: { id: string; date: unknown }[] = [
      e("today", 9),
      { id: "edge", date: new Date(2026, 10, 26, 0, 0, 0) },
      { id: "old", date: new Date(2026, 10, 1, 12) },
      { id: "nodate", date: "?" },
    ];
    const older25 = { id: "nov25", date: new Date(2026, 10, 25, 23, 59) };
    const { recent, older } = splitSlices(
      [...events, older25],
      liveStart,
      (x: any) => new Date(x.date).getTime(),
    );
    expect(recent.map((x) => x.id)).toEqual(["today", "edge", "nodate"]);
    expect(older.map((x) => x.id)).toEqual(["old", "nov25"]);
  });
});
