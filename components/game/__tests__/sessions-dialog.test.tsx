import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SessionsDialog } from "../sessions-dialog";

import type { User } from "@supabase/supabase-js";

// The modal has its own tests; here it shows what it was given.
vi.mock("next/dynamic", () => ({
  default: () => (props: Record<string, unknown>) => (
    <div
      data-open={String(props["open"])}
      data-resume={String(props["resumeDeletion"])}
      data-testid="sessions-modal"
    />
  ),
}));

const registered = { id: "u1", is_anonymous: false } as User;
const guest = { id: "g1", is_anonymous: true } as User;

const renderDialog = (user: User, open = false) =>
  render(<SessionsDialog onClose={vi.fn()} open={open} user={user} />);

describe("SessionsDialog", () => {
  beforeEach(() => {
    globalThis.history.replaceState(null, "", "/en");
  });

  it("reopens at the confirm step when back from Google, and clears the query so a refresh does not repeat it", () => {
    globalThis.history.replaceState(null, "", "/en?account=delete&x=1");
    renderDialog(registered);

    const dialog = screen.getByTestId("sessions-modal");
    expect(dialog).toHaveAttribute("data-open", "true");
    expect(dialog).toHaveAttribute("data-resume", "true");
    expect(globalThis.location.search).toBe("?x=1");
  });

  it("stays closed without the query, until the player opens it", () => {
    renderDialog(registered);
    expect(screen.getByTestId("sessions-modal")).toHaveAttribute(
      "data-open",
      "false",
    );
  });

  it("follows the player's own opening", () => {
    renderDialog(registered, true);
    expect(screen.getByTestId("sessions-modal")).toHaveAttribute(
      "data-open",
      "true",
    );
  });

  it("does not open for a guest", () => {
    globalThis.history.replaceState(null, "", "/en?account=delete");
    renderDialog(guest);

    expect(screen.getByTestId("sessions-modal")).toHaveAttribute(
      "data-open",
      "false",
    );
  });
});
