import { describe, expect, test } from "vitest";

import { BadRequestError } from "@app/lib/errors";

import { PamAccountType } from "../pam/pam-enums";
import { assertAccountOpensFromCli } from "./pam-session-fns";

describe("assertAccountOpensFromCli", () => {
  test("refuses a web app and points the user to the browser", () => {
    const call = () => assertAccountOpensFromCli({ accountType: PamAccountType.WebApp, name: "grafana" });
    expect(call).toThrow(BadRequestError);
    expect(call).toThrow(/'grafana' is a web app.*browser/i);
  });

  test("lets every other type through", () => {
    Object.values(PamAccountType)
      .filter((type) => type !== PamAccountType.WebApp)
      .forEach((accountType) => expect(() => assertAccountOpensFromCli({ accountType, name: "a" })).not.toThrow());
  });
});
