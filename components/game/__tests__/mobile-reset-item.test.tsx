import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MobileResetItem } from "../mobile-reset-item";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));
vi.mock("../contexts", () => ({
  useGameActions: () => ({ resetGame: vi.fn() }),
}));

describe("MobileResetItem", () => {
  it("asks for the reset in place", () => {
    render(<MobileResetItem />);

    expect(screen.getByRole("button", { name: "confirm" })).toBeInTheDocument();
  });
});
