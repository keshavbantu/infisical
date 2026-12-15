import { describe, expect, test, vi } from "vitest";

import { FakeLicenseService } from "@app/domains/platform/license/ce/testing/fake-license-service";
import { ActorType } from "@app/lib/auth/actor-types";

import { PamAccountType } from "../pam/pam-enums";
import { pamAccountServiceFactory } from "./pam-account-service";

vi.mock("@app/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

const ORG_ID = "org-1";
const actor = { principal: { type: ActorType.USER, id: "user-1" }, org: { id: ORG_ID, rootOrgId: ORG_ID } };

const WEB_APP_REFUSAL = "Web app PAM accounts are not available on your current plan. Please upgrade to continue.";

const setup = (enterprisePamAccount: boolean | null) => {
  const pamAccountDAL = { countByOrgId: vi.fn().mockResolvedValue(0), create: vi.fn() };
  const service = pamAccountServiceFactory({
    pamFolderDAL: { findById: vi.fn().mockResolvedValue({ id: "folder-1", projectId: "project-1" }) },
    pamAccountDAL,
    pamAccountTemplateDAL: { findById: vi.fn().mockResolvedValue(undefined) },
    pamPermissionService: { getPamPermission: vi.fn().mockResolvedValue({ assert: () => undefined }) },
    licenseService: new FakeLicenseService().setPlan(ORG_ID, { enterprisePamAccount })
  } as never);

  const create = async (accountType: PamAccountType) => {
    try {
      await service.create({
        projectId: "project-1",
        accountType,
        name: "app",
        folderId: "folder-1",
        templateId: "template-1",
        connectionDetails: {},
        credentials: {},
        actor
      } as never);
      return null;
    } catch (err) {
      return err as Error;
    }
  };
  return { create, pamAccountDAL };
};

describe("enterprise account types", () => {
  test("refuses a web app account without the enterprise plan and creates nothing", async () => {
    const { create, pamAccountDAL } = setup(false);

    const err = await create(PamAccountType.WebApp);

    expect(err?.message).toBe(WEB_APP_REFUSAL);
    expect(pamAccountDAL.create).not.toHaveBeenCalled();
  });

  test("lets a web app account past the plan check on the enterprise plan", async () => {
    const { create } = setup(true);

    const err = await create(PamAccountType.WebApp);

    expect(err?.message).not.toBe(WEB_APP_REFUSAL);
  });

  test("still refuses windows accounts with their own message", async () => {
    const { create, pamAccountDAL } = setup(false);

    const err = await create(PamAccountType.Windows);

    expect(err?.message).toBe(
      "Windows PAM accounts are not available on your current plan. Please upgrade to continue."
    );
    expect(pamAccountDAL.create).not.toHaveBeenCalled();
  });
});
