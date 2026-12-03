import { describe, expect, it } from "vitest";
import { COUNTRY_CARD_CITIES, topDirectoryCities, type DirectoryCity } from "@/server/locations/countries";

const city = (slug: string, count: number): DirectoryCity => ({ slug, name: slug, count });

describe("the city links on a country card", () => {
  it("puts the cities with the most live ads first, and keeps the given order for equal counts", () => {
    const list = [city("a", 1), city("b", 5), city("c", 5), city("d", 0)];
    expect(topDirectoryCities(list).map((row) => row.slug)).toEqual(["b", "c", "a", "d"]);
  });

  it("shows at most the card limit, however many cities a country has", () => {
    const many = Array.from({ length: 10_000 }, (_, i) => city(`c${i}`, i % 7));
    expect(topDirectoryCities(many)).toHaveLength(COUNTRY_CARD_CITIES);
    expect(topDirectoryCities(many, 3)).toHaveLength(3);
    expect(topDirectoryCities(many, 0)).toEqual([]);
  });

  it("does not change the list it is given", () => {
    const list = [city("a", 1), city("b", 9)];
    topDirectoryCities(list);
    expect(list.map((row) => row.slug)).toEqual(["a", "b"]);
  });
});
