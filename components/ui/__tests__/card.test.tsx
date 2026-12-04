import { render } from "@testing-library/react";
import { describe, it, expect } from "vitest";

import { Card } from "../card";

describe("Card", () => {
  it("matches snapshot", () => {
    const { asFragment } = render(
      <Card className="mt-4">
        <p>Card Content</p>
      </Card>,
    );
    expect(asFragment()).toMatchSnapshot();
  });
});
