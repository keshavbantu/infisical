import { describe, expect, test } from "vitest";

import { PamAccountType } from "../pam/pam-enums";
import { DEFAULT_ACCOUNT_TEMPLATES } from "./pam-project-bootstrap";

describe("DEFAULT_ACCOUNT_TEMPLATES", () => {
  test("a new org gets a recorded web-app template", () => {
    const template = DEFAULT_ACCOUNT_TEMPLATES.find((t) => t.type === PamAccountType.WebApp);
    expect(template).toMatchObject({ name: "web-app", settings: { recordingEnabled: true } });
  });

  test("the web-app template starts with log masking off, since its recordings are pictures", () => {
    const template = DEFAULT_ACCOUNT_TEMPLATES.find((t) => t.type === PamAccountType.WebApp);
    expect(template?.settings.sessionLogMaskingBuiltInDetection).toBe(false);
  });
});
