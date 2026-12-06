import { deName } from "@/utils/frenchElision";

describe("deName", () => {
  it("élide devant une voyelle ou un h", () => {
    expect(deName("Abebech Lisyäl Aynalem")).toBe("d’Abebech Lisyäl Aynalem");
    expect(deName("Émile")).toBe("d’Émile");
    expect(deName("Hugo")).toBe("d’Hugo");
  });
  it("garde « de » devant une consonne", () => {
    expect(deName("Léo")).toBe("de Léo");
    expect(deName(" Nina ")).toBe("de Nina");
  });
  it("Y : élidé devant une consonne, pas devant une voyelle", () => {
    expect(deName("Yves")).toBe("d’Yves");
    expect(deName("Yvonne")).toBe("d’Yvonne");
    expect(deName("Yasmine")).toBe("de Yasmine");
    expect(deName("Yanis")).toBe("de Yanis");
  });
  it("majuscule accentuée et prénom vide", () => {
    expect(deName("Élodie")).toBe("d’Élodie");
    expect(deName("Œlie")).toBe("d’Œlie");
    expect(deName("  ")).toBe("");
  });
});
