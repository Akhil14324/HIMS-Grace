import { describe, expect, it } from "vitest";

import { describeTarget } from "../../scripts/lib/bootstrap";

describe("describeTarget", () => {
  it("shows the host and database but no login", () => {
    const target = describeTarget("postgresql://owner:hidden-value@db.example.test:6543/hims?sslmode=require");
    expect(target).toEqual({ host: "db.example.test:6543", database: "hims" });
    expect(JSON.stringify(target)).not.toMatch(/owner|hidden-value/);
  });

  it("shows a host given as a query parameter, which overrides the address", () => {
    expect(describeTarget("postgresql://u:p@localhost/hims?host=elsewhere.test").host).toBe("elsewhere.test:5432");
  });

  it("refuses a URL with no database", () => {
    expect(() => describeTarget("postgresql://u:p@localhost:5432")).toThrow(/name a database/);
  });
});
