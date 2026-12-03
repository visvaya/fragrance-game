import { NextIntlClientProvider } from "next-intl";

import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { HIDDEN_CLUES, type RevealedClues } from "@/lib/game/clue-reveal";
import messages from "@/messages/en.json";

import { GameStateProvider } from "../contexts";
import { RevealImage } from "../reveal-image";

function renderClue(accords: RevealedClues["accords"]) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <GameStateProvider
        attempts={[]}
        clues={{ ...HIDDEN_CLUES, accords }}
        dailyPerfume={{
          concentration: undefined,
          difficulty: undefined,
          id: "daily",
          imageUrl: "/placeholder.svg",
          name: "Mystery Perfume",
        }}
        gameState="playing"
        loading={false}
        maxAttempts={6}
        puzzle={null}
        sessionId={null}
        sessionReady
        user={null}
      >
        <RevealImage />
      </GameStateProvider>
    </NextIntlClientProvider>,
  );
}

describe("RevealImage", () => {
  it("shows the picture when the puzzle has one", () => {
    // Outside Next.js the image component does not see images.qualities of next.config.ts.
    vi.spyOn(console, "warn").mockReturnValue(undefined);
    renderClue(null);
    expect(screen.getByAltText("Mystery perfume image")).toBeInTheDocument();
    expect(screen.getByText("Visual Evidence")).toBeInTheDocument();
    expect(screen.queryByText("Main Accords")).not.toBeInTheDocument();
  });

  it("shows the accords of a puzzle without a picture", async () => {
    renderClue([null, null, null, null, "Spicy"]);
    expect(
      await screen.findByRole("img", { name: /spicy$/ }),
    ).toBeInTheDocument();
    expect(screen.getByText("Main Accords")).toBeInTheDocument();
    expect(
      screen.queryByAltText("Mystery perfume image"),
    ).not.toBeInTheDocument();
  });
});
