import { getMomentRepasFromHeure, getTypeSolideForMoment } from "@/constants/dashboardConfig";

const at = (h: number, m = 0) => new Date(2026, 11, 10, h, m);

describe("repas solide : valeurs proposées selon l'heure", () => {
  it.each([
    [7, "petit_dejeuner", "cereales"],
    [10, "petit_dejeuner", "cereales"],
    [12, "dejeuner", "puree"],
    [16, "gouter", "yaourt"],
    [17, "gouter", "yaourt"],
    [19, "diner", "puree"],
    [23, "collation", "puree"],
    [3, "collation", "puree"],
  ])("%ih : %s, %s", (h, moment, type) => {
    const m = getMomentRepasFromHeure(at(h, 30));
    expect(m).toBe(moment);
    expect(getTypeSolideForMoment(m)).toBe(type);
  });

  it("moment absent : purée", () => {
    expect(getTypeSolideForMoment(undefined)).toBe("puree");
  });
});
