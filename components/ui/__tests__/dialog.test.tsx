import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Dialog, DialogContent, DialogTitle } from "../dialog";
import { DialogOpenContext } from "../dialog-open-context";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

describe("DialogContent and the guest check", () => {
  it("reports while it is open, so the guest check waits behind it unseen", () => {
    const report = vi.fn();
    const renderDialog = (open: boolean) => (
      <DialogOpenContext value={report}>
        <Dialog open={open}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>How to play</DialogTitle>
          </DialogContent>
        </Dialog>
      </DialogOpenContext>
    );
    const view = render(renderDialog(false));
    expect(report).not.toHaveBeenCalled();

    view.rerender(renderDialog(true));
    expect(report).toHaveBeenLastCalledWith(true);

    view.rerender(renderDialog(false));
    expect(report).toHaveBeenLastCalledWith(false);
    expect(report).toHaveBeenCalledTimes(2);
  });
});
