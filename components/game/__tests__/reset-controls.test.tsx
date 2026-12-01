import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockEnv } = vi.hoisted(() => {
  const env: { NEXT_PUBLIC_GAME_RESET_ENABLED: string | undefined } = {
    NEXT_PUBLIC_GAME_RESET_ENABLED: undefined,
  };
  return { mockEnv: env };
});

vi.mock("@/lib/public-env", () => ({ publicEnv: mockEnv }));
vi.mock("next/dynamic", () => ({
  default: () => () => <button type="button">reset</button>,
}));

async function renderControls(flag: string | undefined) {
  mockEnv.NEXT_PUBLIC_GAME_RESET_ENABLED = flag;
  const { MobileResetItem, ResetButton } = await import("../reset-controls");
  render(
    <>
      <ResetButton tooltipDisabled={false} />
      <MobileResetItem />
    </>,
  );
}

describe("reset controls", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it.each([undefined, "false"])(
    "are absent when the flag is %s",
    async (flag) => {
      await renderControls(flag);

      expect(screen.queryByRole("button")).not.toBeInTheDocument();
    },
  );

  it("are shown when the flag is on", async () => {
    await renderControls("true");

    expect(screen.getAllByRole("button")).toHaveLength(2);
  });
});
