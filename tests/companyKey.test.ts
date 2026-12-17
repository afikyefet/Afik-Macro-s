import { describe, expect, it } from "vitest";
import { companyKey } from "../src/utils/companyKey";
import vectors from "./company-key.vectors.json";

// Same vectors as Job Tracker's test/company-key.vectors.json: both repos must give the same keys.
describe("companyKey vectors", () => {
  it.each(vectors.cases)("$name → $key", ({ name, key }) => {
    expect(companyKey(name, vectors.aliases)).toBe(key);
  });
});
