import { describe, expect, test } from "vitest";

import { isEnterprisePamAccountType, PamAccountType } from "./enums";

describe("isEnterprisePamAccountType", () => {
  test("puts windows and web app accounts behind the enterprise plan", () => {
    expect(isEnterprisePamAccountType(PamAccountType.Windows)).toBe(true);
    expect(isEnterprisePamAccountType(PamAccountType.WindowsAd)).toBe(true);
    expect(isEnterprisePamAccountType(PamAccountType.WebApp)).toBe(true);
  });

  test("leaves other account types on every plan", () => {
    expect(isEnterprisePamAccountType(PamAccountType.Postgres)).toBe(false);
    expect(isEnterprisePamAccountType(PamAccountType.SSH)).toBe(false);
    expect(isEnterprisePamAccountType(undefined)).toBe(false);
  });
});
