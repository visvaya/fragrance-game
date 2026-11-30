import { NextIntlClientProvider } from "next-intl";

import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import en from "@/messages/en.json";
import pl from "@/messages/pl.json";

import { AccordStrips } from "../accord-strips";

function renderStrips(accords: (string | null)[], locale: "en" | "pl" = "en") {
  return render(
    <NextIntlClientProvider
      locale={locale}
      messages={locale === "en" ? en : pl}
    >
      <AccordStrips accords={accords} />
    </NextIntlClientProvider>,
  );
}

describe("AccordStrips", () => {
  it("names the uncovered accords and says which are hidden, strongest first", () => {
    renderStrips([null, null, "Green", "Fougère", "Spicy"]);
    expect(
      screen.getByRole("img", {
        name: "Main accords from the strongest: hidden, hidden, green, fougère, spicy",
      }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("?")).toHaveLength(2);
    expect(screen.getByText("green")).toBeInTheDocument();
  });

  it("gives a hidden accord no color of its own", () => {
    renderStrips([null, "Woody"]);
    const strips = screen.getByRole("img").innerHTML;
    expect(strips.match(/--accord-[a-z]+/g)).toEqual(["--accord-woody"]);
  });

  it("translates the accords", () => {
    renderStrips(["Woody"], "pl");
    expect(screen.getByText("drzewny")).toBeInTheDocument();
  });

  it("shows an accord it does not know under its catalogue name", () => {
    renderStrips(["Metallic"]);
    expect(screen.getByText("Metallic")).toBeInTheDocument();
  });
});
