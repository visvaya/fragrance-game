import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { DifficultyDisplay } from "../difficulty-display";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

describe("DifficultyDisplay", () => {
  it("shows the label and as many full stars as the level", () => {
    render(<DifficultyDisplay level={4} />);

    expect(screen.getByText("hard")).toBeInTheDocument();
    const stars = screen.getAllByText("★");
    expect(
      stars.filter((star) => star.classList.contains("opacity-100")),
    ).toHaveLength(4);
  });
});
