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
});
