import { describe, expect, test } from "vitest";

import {
  hasPamFieldValue,
  isEnterprisePamAccountType,
  PamAccountType,
  pamAccountTypeOpensFromCli
} from "./enums";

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

describe("hasPamFieldValue", () => {
  test("treats a missing value, a blank string and an empty list as not set", () => {
    expect(hasPamFieldValue(undefined)).toBe(false);
    expect(hasPamFieldValue(null)).toBe(false);
    expect(hasPamFieldValue("")).toBe(false);
    expect(hasPamFieldValue([])).toBe(false);
  });

  test("treats a list with entries, text, false and zero as set", () => {
    expect(hasPamFieldValue(["sso.example.com:443"])).toBe(true);
    expect(hasPamFieldValue("https://app.example.com")).toBe(true);
    expect(hasPamFieldValue(false)).toBe(true);
    expect(hasPamFieldValue(0)).toBe(true);
  });
});

describe("pamAccountTypeOpensFromCli", () => {
  test("keeps web app accounts out of the CLI, which refuses them", () => {
    expect(pamAccountTypeOpensFromCli(PamAccountType.WebApp)).toBe(false);
  });

  test("lets every other account type open from the CLI", () => {
    expect(pamAccountTypeOpensFromCli(PamAccountType.Postgres)).toBe(true);
    expect(pamAccountTypeOpensFromCli(PamAccountType.Windows)).toBe(true);
  });
});
