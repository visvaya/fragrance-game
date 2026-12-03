import { afterEach, describe, expect, it, vi } from "vitest";

/** Loads the module afresh, because it reads the environment once at import. */
async function loadWithDeploymentEnv(value: string | undefined) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", value);
  return import("../public-env");
}

describe("isPreviewDeployment", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("is true on a preview deployment", async () => {
    const { isPreviewDeployment } = await loadWithDeploymentEnv("preview");
    expect(isPreviewDeployment()).toBe(true);
  });

  it("is false in production and without a deployment environment", async () => {
    const production = await loadWithDeploymentEnv("production");
    expect(production.isPreviewDeployment()).toBe(false);
    const unset = await loadWithDeploymentEnv(undefined);
    expect(unset.isPreviewDeployment()).toBe(false);
  });
});
