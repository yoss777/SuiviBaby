// Contenu du widget iPhone (BebeMaintenant.ios.tsx), rendu sans WidgetKit :
// libellés de rappel, liens et clé, Proche, expiration à 24 h, petit format.
jest.mock("expo-widgets", () => ({ createWidget: (_n: string, fn: unknown) => fn }));

import { KEY, NOW, H, at, napLive, widgetProps } from "./helpers/widgetFixtures";
import { allText, compileWidget, dumpWidget } from "./helpers/widgetTree";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const render = compileWidget(require("@/widgets/BebeMaintenant.ios").default, "ios");
const show = (over: Record<string, unknown> = {}, family = "systemMedium", nowMs = NOW) =>
  dumpWidget(render(widgetProps(over), { colorScheme: "light", widgetFamily: family, date: new Date(nowMs) }));

it("au repos : derniers repas et change, liens vers leurs formulaires, fond vers l'Accueil", () => {
  const d = show();
  expect(allText(d)).toContain("Dernier repas");
  expect(allText(d)).toContain("2h00");
  expect(d.links).toContain("suivibaby:///baby/home");
  expect(d.links.some((l) => l.includes("widget=meal&child=c1"))).toBe(true);
  expect(d.links.some((l) => l.includes("widget=diaper&child=c1"))).toBe(true);
  expect(d.links.some((l) => l.includes("widget=sleep&child=c1"))).toBe(true);
});

it("rappel dépassé : « rappel / dépassé » et « rappel · hier 23:10 » (court, colonne étroite)", () => {
  const d = show({
    lastMealMs: at(-1, 23, 10),
    alerts: { mealAtMs: at(0, 2, 10) },
    day: { mealsCount: 0, bottleMl: 0, lastMealMs: at(-1, 23, 10), diapersCount: 2, lastDiaperMs: NOW - 3 * H, sleepMinutes: 0 },
  });
  expect(d.texts).toContain("dépassé");
  expect(allText(d)).toContain("rappel · hier 23:10");
});

it("dernier change il y a plusieurs jours : « dernier le JJ/MM »", () => {
  const d = show({ day: { mealsCount: 3, bottleMl: 0, lastMealMs: NOW - 2 * H, diapersCount: 0, lastDiaperMs: at(-3, 9), sleepMinutes: 0 } });
  expect(allText(d)).toContain("dernier le 13/11");
});

it("sieste en cours : « ■ » (icône seule, le chrono reste lisible), boutons ▶ ; liens démarrer/arrêter avec la clé de l'appareil", () => {
  const d = show({ lives: [napLive(NOW - H)] });
  expect(d.texts).toContain("■");
  expect(d.texts).toContain("Sieste · 14:00");
  const stop = d.links.find((l) => l.includes("widget=sleep-stop"));
  const walk = d.links.find((l) => l.includes("widget=walk-start"));
  expect(stop).toContain(`&k=${KEY}`);
  expect(walk).toContain(`&k=${KEY}`);
  // Pas de « ▶ Sieste » quand une sieste tourne déjà.
  expect(d.texts).not.toContain("▶ Sieste");
  expect(d.a11y).toContain("Démarrer une balade");
});

it("sans clé (widget pas encore à jour) : liens sans &k= (l'app demandera confirmation)", () => {
  const d = show({ lives: [napLive(NOW - H)], linkKey: undefined });
  expect(d.links.every((l) => !l.includes("&k="))).toBe(true);
});

it("Proche (lecture seule) : ni bouton démarrer/arrêter, tous les liens vers l'Accueil", () => {
  const d = show({ canWrite: false, lives: [napLive(NOW - H)] });
  expect(d.texts).not.toContain("■ Arrêter");
  expect(allText(d)).not.toContain("▶");
  expect(d.links.every((l) => l === "suivibaby:///baby/home")).toBe(true);
});

it("données de plus de 24 h : ni prénom ni données, invitation à ouvrir l'app (toutes les familles)", () => {
  for (const family of ["systemSmall", "systemMedium", "systemLarge", "accessoryRectangular", "accessoryInline"]) {
    const d = show({ generatedAtMs: NOW - 25 * H }, family);
    const visible = `${allText(d)} ${d.a11y.join(" ")}`;
    for (const leak of ["Léa", "Martin", "repas", "rep.", "change", "ch.", "Dernier", "sommeil", "dodo"]) {
      expect(visible).not.toContain(leak);
    }
    expect(d.links.every((l) => l === "suivibaby:///baby/home")).toBe(true);
  }
  expect(allText(show({ generatedAtMs: NOW - 25 * H }))).toContain("Ouvrez SuiviBaby pour mettre à jour");
});

it("petit format : un seul lien (repas au repos), bande du jour", () => {
  const d = show({}, "systemSmall");
  expect(d.links.filter((l) => l.startsWith("suivibaby")).some((l) => l.includes("widget=meal"))).toBe(true);
  // Icônes (couverts, goutte, lune) + chiffres : plus d'abréviations tronquées.
  expect(d.texts).toEqual(expect.arrayContaining(["3", "2", "1h35"]));
  expect(allText(d)).not.toMatch(/rep\.|ch\.|dodo/);
});

it("canari : le plugin expo-widgets fournit bien le code source du widget, et il rend un arbre", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  expect(typeof require("@/widgets/BebeMaintenant.ios").default).toBe("string");
  expect(show().texts.length).toBeGreaterThan(3);
});

describe("session oubliée ? (staleAtMs)", () => {
  const raw = (live: Record<string, unknown>, nowMs: number, scheme = "light") =>
    JSON.stringify(render(widgetProps({ lives: [live] }), { colorScheme: scheme, widgetFamily: "systemMedium", date: new Date(nowMs) }));
  const stale = (startMs: number, staleAtMs: number) => ({ ...napLive(startMs), staleAtMs });

  it("avant le seuil : titre normal, chrono non ambre, rien de plus dans la phrase parlée", () => {
    const l = stale(NOW - 5 * H, NOW + H);
    const d = show({ lives: [l] });
    expect(allText(d)).not.toContain("oubliée");
    expect(d.a11y.join(" ")).not.toContain("oubliée");
    expect(raw(l, NOW)).not.toContain("#8A4B00");
  });

  it("au seuil : « Sieste · oubliée ? », chrono ambre (clair et sombre), phrase parlée complétée", () => {
    const l = stale(NOW - 6 * H, NOW);
    const d = show({ lives: [l] });
    expect(d.texts).toContain("Sieste · oubliée ?");
    expect(d.a11y.join(" ")).toContain(", oubliée ? à vérifier");
    expect(raw(l, NOW)).toContain("#8A4B00");
    expect(raw(l, NOW, "dark")).toContain("#FBBF24");
  });

  it("la tétée n'est jamais concernée", () => {
    const nursing = { ...napLive(NOW - 20 * H), kind: "nursing", nap: null, side: "G", staleAtMs: NOW - H };
    expect(allText(show({ lives: [nursing] }))).not.toContain("oubliée");
  });
});

it("widget vidé (aucun enfant) : écran neutre, pas « Aucun repas noté » (A06)", () => {
  for (const family of ["systemSmall", "systemMedium"]) {
    const d = show({ childId: undefined, childName: "", lastMealMs: null, day: null, lives: [], live: null, recent: [] }, family);
    expect(allText(d)).toContain("Ouvrez SuiviBaby pour mettre à jour");
    expect(allText(d)).not.toContain("Aucun repas noté");
  }
});

it("« 1 j » à 24 h révolues, comme Android : 23 h 55 reste une durée", () => {
  const before = allText(show({ lastMealMs: NOW - (23 * H + 55 * 60_000) }));
  expect(before).not.toContain("1 j");
  expect(before).toContain("23h55");
  expect(allText(show({ lastMealMs: NOW - 24 * H }))).toContain("1 j");
});

it("jours entiers écoulés : 39 h donne « 1 j » et « 1 jour », pas 2 (A08)", () => {
  const d = show({ lastMealMs: NOW - 39 * H });
  expect(allText(d)).toContain("1 j");
  expect(allText(d)).not.toContain("2 j");
});
