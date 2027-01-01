// Contenu du widget Android (BebeMaintenant.android.tsx), rendu sans Glance :
// libellés de rappel, liens et clé, Proche, expiration à 24 h, ligne sommeil.
jest.mock("expo-widgets", () => ({ createWidget: (_n: string, fn: unknown) => fn }));

import { KEY, NOW, H, at, napLive, widgetProps } from "./helpers/widgetFixtures";
import { allText, compileWidget, dumpWidget } from "./helpers/widgetTree";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const render = compileWidget(require("@/widgets/BebeMaintenant.android").default, "android");
const show = (over: Record<string, unknown> = {}, size = { widthDp: 420, heightDp: 222 }) =>
  dumpWidget(render(widgetProps(over), { colorScheme: "light", nativeLevel: 3, ...size }));

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
});
afterEach(() => jest.useRealTimers());

it("au repos : derniers repas et change, ligne sommeil vers son formulaire", () => {
  const d = show();
  expect(allText(d)).toContain("Dernier repas");
  expect(d.links.some((l) => l.includes("widget=meal&child=c1"))).toBe(true);
  expect(d.links.some((l) => l.includes("widget=diaper&child=c1"))).toBe(true);
  expect(d.links.some((l) => l.includes("widget=sleep&child=c1"))).toBe(true);
});

it("rappel dépassé : « rappel / dépassé » et « rappel · dernier hier à 23:10 »", () => {
  const d = show({
    lastMealMs: at(-1, 23, 10),
    alerts: { mealAtMs: at(0, 2, 10) },
    day: { mealsCount: 0, bottleMl: 0, lastMealMs: at(-1, 23, 10), diapersCount: 2, lastDiaperMs: NOW - 3 * H, sleepMinutes: 0 },
  });
  expect(d.texts).toContain("dépassé");
  // À 420 dp, le libellé est raccourci pour tenir (lateSub) : texte exact.
  expect(d.texts).toContain("rappel · hier à 23:10");
});

it("sieste en cours : liens démarrer/arrêter avec la clé de l'appareil", () => {
  const d = show({ lives: [napLive(NOW - H)] });
  const stop = d.links.find((l) => l.includes("widget=sleep-stop"));
  expect(stop).toContain(`&k=${KEY}`);
  expect(d.links.find((l) => l.includes("widget=walk-start"))).toContain(`&k=${KEY}`);
});

it("Proche (lecture seule) : ni démarrer ni arrêter, liens vers l'Accueil seulement", () => {
  const d = show({ canWrite: false, lives: [napLive(NOW - H)] });
  expect(d.links.some((l) => /widget=(sleep|walk|nursing)-(start|stop)/.test(l))).toBe(false);
  expect(d.links.every((l) => l === "suivibaby:///baby/home")).toBe(true);
});

it("données de plus de 24 h : ni prénom ni données, invitation à ouvrir l'app (grand et petit)", () => {
  for (const size of [{ widthDp: 420, heightDp: 222 }, { widthDp: 200, heightDp: 200 }]) {
    const d = show({ generatedAtMs: NOW - 25 * H }, size);
    const visible = `${allText(d)} ${d.a11y.join(" ")}`;
    for (const leak of ["Léa", "Martin", "repas", "rep.", "change", "ch.", "Dernier", "sommeil", "dodo"]) {
      expect(visible).not.toContain(leak);
    }
    expect(allText(d)).toContain("Ouvrez SuiviBaby pour mettre à jour");
    expect(d.links.every((l) => l === "suivibaby:///baby/home")).toBe(true);
  }
});

it("sans repas noté : le dernier change reste visible", () => {
  const d = show({ lastMealMs: null, day: { mealsCount: 0, bottleMl: 0, lastMealMs: null, diapersCount: 1, lastDiaperMs: NOW - H, sleepMinutes: 0 } });
  expect(allText(d)).toContain("Dernier change");
});

describe("session oubliée ? (staleAtMs)", () => {
  const raw = (live: Record<string, unknown>, scheme = "light") =>
    JSON.stringify(render(widgetProps({ lives: [live] }), { colorScheme: scheme, nativeLevel: 3, widthDp: 420, heightDp: 222 }));
  const stale = (startMs: number, staleAtMs: number) => ({ ...napLive(startMs), staleAtMs });

  it("avant le seuil : titre normal, chrono non ambre", () => {
    const l = stale(NOW - 5 * H, NOW + H);
    const d = show({ lives: [l] });
    expect(allText(d)).not.toContain("oubliée");
    expect(d.a11y.join(" ")).not.toContain("oubliée");
    expect(raw(l)).not.toContain("#8A4B00");
  });

  it("au seuil : « Sieste · oubliée ? », chrono ambre (clair et sombre), phrase parlée complétée", () => {
    const l = stale(NOW - 6 * H, NOW);
    const d = show({ lives: [l] });
    expect(allText(d)).toContain("Sieste · oubliée ?");
    expect(d.a11y.join(" ")).toContain(", oubliée ? à vérifier");
    expect(raw(l)).toContain("#8A4B00");
    expect(raw(l, "dark")).toContain("#FBBF24");
  });

  it("redessin programmé à l'instant staleAtMs", () => {
    const l = stale(NOW - 5 * H, NOW + 20 * 60_000);
    expect(raw(l)).toContain(`"atMs":${NOW + 20 * 60_000}`);
  });
});

describe("petit format au repos : dernier repas de plus de 24 h (A01)", () => {
  const SMALL = { widthDp: 200, heightDp: 200 };
  const rest = (mealMs: number) =>
    show({ lastMealMs: mealMs, day: { mealsCount: 0, bottleMl: 0, lastMealMs: mealMs, diapersCount: 0, lastDiaperMs: null, sleepMinutes: 0 } }, SMALL);

  it("4 jours : « 4 j » et la date, jamais l'horloge qui repart de 0h00", () => {
    const d = rest(at(-4, 6, 6));
    expect(d.texts).toContain("4 j");
    expect(d.texts).toContain("le 12/11");
    expect(JSON.stringify(d)).not.toContain("H'h'mm");
  });

  it("hier, moins de 23 h 50 : durée native et « hier à 23:10 »", () => {
    const d = rest(at(-1, 23, 10));
    expect(d.texts).toContain("hier à 23:10");
    expect(d.texts).not.toContain("1 j");
  });

  it("aujourd'hui : « à 13:00 » inchangé", () => {
    expect(rest(at(0, 13, 0)).texts).toContain("à 13:00");
  });
});

it("petit format au repos : « > 23 h » puis redessin au passage à « 1 j »", () => {
  const meal = NOW - 23 * H;
  const raw = JSON.stringify(
    render(widgetProps({ lastMealMs: meal, day: { mealsCount: 0, bottleMl: 0, lastMealMs: meal, diapersCount: 0, lastDiaperMs: null, sleepMinutes: 0 } }), {
      colorScheme: "light",
      nativeLevel: 3,
      widthDp: 200,
      heightDp: 200,
    }),
  );
  // Seuil à 23 h (marge d'1 h pour l'alarme) : « > 23 h » tout de suite, puis « 1 j » à 24 h.
  expect(raw).toContain("> 23 h");
  expect(raw).toContain(`"atMs":${meal + 24 * H}`);
});

it("oubliée ? avec données anciennes : titre en ambre même si le chrono est gris (A09)", () => {
  const l = { ...napLive(NOW - 7 * H), staleAtMs: NOW - H };
  const raw = JSON.stringify(
    render(widgetProps({ lives: [l], generatedAtMs: NOW - 3 * H }), { colorScheme: "light", nativeLevel: 3, widthDp: 420, heightDp: 222 }),
  );
  expect(raw).toContain("oubliée ?");
  expect(raw).toContain("#8A4B00");
});

it("petit format, sommeil en cours : total 🌙 natif qui avance seul (A04)", () => {
  const start = NOW - 20 * 60_000;
  const raw = JSON.stringify(
    render(
      widgetProps({
        lives: [napLive(start)],
        day: { mealsCount: 1, bottleMl: 0, lastMealMs: NOW - 2 * H, diapersCount: 1, lastDiaperMs: NOW - H, sleepMinutes: 0, sleepRunningFromMs: start },
      }),
      { colorScheme: "light", nativeLevel: 3, widthDp: 200, heightDp: 200 },
    ),
  );
  // Toujours « H'h'mm » (« 0h20 ») : un format en minutes repartirait de 0 à 1 h
  // si l'alarme de redessin tardait.
  expect(raw).toContain(`"startMs":${start},"pattern":"H'h'mm","color":"#1f2937","fontSize":12`);
  expect(raw).not.toContain("m' min'");
});

it("jours entiers écoulés : 39 h donne « 1 j », pas « 2 j » (A08)", () => {
  const meal = NOW - 39 * H;
  const d = show({ lastMealMs: meal, day: { mealsCount: 0, bottleMl: 0, lastMealMs: meal, diapersCount: 0, lastDiaperMs: null, sleepMinutes: 0 } }, { widthDp: 200, heightDp: 200 });
  expect(d.texts).toContain("1 j");
  expect(d.texts).not.toContain("2 j");
});

it("widget vidé (aucun enfant) : écran neutre, pas « Aucun repas noté » (A06)", () => {
  for (const size of [{ widthDp: 420, heightDp: 222 }, { widthDp: 200, heightDp: 200 }]) {
    const d = show({ childId: undefined, childName: "", lastMealMs: null, day: null, lives: [], live: null, recent: [] }, size);
    expect(allText(d)).toContain("Ouvrez SuiviBaby pour mettre à jour");
    expect(allText(d)).not.toContain("Aucun repas noté");
  }
});

it("session ouverte depuis plus de 23 h : texte, pas l'horloge qui repart de 0h00", () => {
  const start = NOW - (100 * H + 12 * 60_000);
  const raw = JSON.stringify(render(widgetProps({ lives: [{ ...napLive(start), staleAtMs: start + 6 * H }] }), { colorScheme: "light", nativeLevel: 3, widthDp: 420, heightDp: 222 }));
  expect(raw).toContain("4 j");
  expect(raw).not.toContain(`"startMs":${start}`);
});

it("trois sessions, l'une oubliée : « Sieste ? » en ambre sur la tuile compacte (A09)", () => {
  const stale = { ...napLive(NOW - 7 * H), staleAtMs: NOW - H };
  const walk = (startMs: number) => ({ ...napLive(startMs), kind: "walk", nap: null });
  const raw = JSON.stringify(
    render(widgetProps({ lives: [stale, walk(NOW - 10 * 60_000), { ...napLive(NOW - 20 * 60_000), nap: false }], generatedAtMs: NOW - 3 * H }), {
      colorScheme: "light",
      nativeLevel: 3,
      widthDp: 420,
      heightDp: 222,
    }),
  );
  // « Sieste ? » : court (colonne de 56 dp) et distingue deux sessions oubliées.
  expect(raw).toContain("Sieste ?");
  expect(raw).toContain("#8A4B00");
});

it("petit widget étroit : si le total de sommeil ne peut pas avancer faute de place, il est masqué, repas et changes restent (A05)", () => {
  const start = NOW - 20 * 60_000;
  const d = show(
    {
      lives: [napLive(start)],
      day: { mealsCount: 5, bottleMl: 0, lastMealMs: NOW - H, diapersCount: 10, lastDiaperMs: NOW - H, sleepMinutes: 0, sleepRunningFromMs: start },
    },
    { widthDp: 150, heightDp: 200 },
  );
  expect(d.texts).toContain("🍼");
  expect(d.texts).toContain("💧");
  // Un total figé (« 20m ») serait faux quelques minutes plus tard.
  expect(d.texts).not.toContain("🌙");
  expect(d.texts).not.toContain("20m");
});

it("sommeil en cours sans vues natives récentes : total masqué plutôt que figé", () => {
  const start = NOW - 20 * 60_000;
  const d = dumpWidget(
    render(
      widgetProps({
        lives: [napLive(start)],
        day: { mealsCount: 1, bottleMl: 0, lastMealMs: NOW - 2 * H, diapersCount: 1, lastDiaperMs: NOW - H, sleepMinutes: 0, sleepRunningFromMs: start },
      }),
      { colorScheme: "light", nativeLevel: 2, widthDp: 200, heightDp: 200 },
    ),
  );
  expect(d.texts).toContain("💧");
  expect(d.texts).not.toContain("🌙");
});

it("aucun sommeil en cours : total du jour figé affiché (il ne bouge pas)", () => {
  const d = show(
    { day: { mealsCount: 1, bottleMl: 0, lastMealMs: NOW - 2 * H, diapersCount: 1, lastDiaperMs: NOW - H, sleepMinutes: 95 } },
    { widthDp: 200, heightDp: 200 },
  );
  expect(d.texts).toContain("🌙");
  expect(d.texts).toContain("1h35");
});

// Durées natives toujours « H'h'mm » (« 0h59 », « 1h00 », « 1h03 ») : aucun
// changement de format à 1 h, donc rien ne dépend d'un redessin à ce moment-là
// (l'alarme n'est pas exacte : « 3 min » s'affichait au lieu de « 1h03 »).
describe("format « 0h45 » : passage de 59 min à 1h00 et 1h03 sans redessin", () => {
  const M = 60_000;
  const rawOf = (over: Record<string, unknown>, size = { widthDp: 420, heightDp: 222 }) =>
    JSON.stringify(render(widgetProps(over), { colorScheme: "light", nativeLevel: 3, ...size }));
  const elapsedPatterns = (raw: string) => [...raw.matchAll(/"pattern":"([^"]+)"/g)].map((m) => m[1]);
  const restDay = (meal: number, diaper: number) => ({
    lastMealMs: meal,
    day: { mealsCount: 1, bottleMl: 0, lastMealMs: meal, diapersCount: 1, lastDiaperMs: diaper, sleepMinutes: 0 },
  });

  for (const min of [59, 60, 63]) {
    it(`${min} min : tuile de sieste en cours en « H'h'mm », aucun redessin à début + 1 h`, () => {
      const start = NOW - min * M;
      const raw = rawOf({ lives: [napLive(start)] });
      expect(raw).toContain(`"startMs":${start},"pattern":"H'h'mm"`);
      expect(elapsedPatterns(raw).every((p) => p === "H'h'mm")).toBe(true);
      expect(raw).not.toContain(`"atMs":${start + H}`);
    });

    it(`${min} min : derniers repas et change (grand format) en « H'h'mm »`, () => {
      const meal = NOW - min * M;
      const diaper = NOW - (min - 2) * M;
      const raw = rawOf(restDay(meal, diaper));
      expect(raw).toContain(`"startMs":${meal},"pattern":"H'h'mm"`);
      expect(raw).toContain(`"startMs":${diaper},"pattern":"H'h'mm"`);
      expect(elapsedPatterns(raw).every((p) => p === "H'h'mm")).toBe(true);
      expect(raw).not.toContain(`"atMs":${meal + H}`);
      expect(raw).not.toContain(`"atMs":${diaper + H}`);
    });

    it(`${min} min : dernier repas (petit format) en « H'h'mm »`, () => {
      const meal = NOW - min * M;
      const raw = rawOf(restDay(meal, NOW - 3 * H), { widthDp: 200, heightDp: 200 });
      expect(raw).toContain(`"startMs":${meal},"pattern":"H'h'mm"`);
      expect(raw).not.toContain(`"atMs":${meal + H}`);
    });

    it(`${min} min : total de sommeil en cours (colonne du jour, grand format) en « H'h'mm »`, () => {
      const start = NOW - min * M;
      const raw = rawOf({
        lives: [napLive(start)],
        day: { mealsCount: 1, bottleMl: 0, lastMealMs: NOW - 3 * H, diapersCount: 1, lastDiaperMs: NOW - 3 * H, sleepMinutes: 0, sleepRunningFromMs: start },
      });
      expect(elapsedPatterns(raw).length).toBeGreaterThan(0);
      expect(elapsedPatterns(raw).every((p) => p === "H'h'mm")).toBe(true);
      expect(raw).not.toContain(`"atMs":${start + H}`);
    });
  }
});
