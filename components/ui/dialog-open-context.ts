import { createContext, use } from "react";

/**
 * Lets every open dialog tell the game provider about itself. The guest check waits behind
 * open dialogs unseen: taking focus from one made its focus trap take it back (and select the
 * typed text in a form), and the player cannot play until the dialog closes anyway.
 */
export const DialogOpenContext = createContext<(open: boolean) => void>(
  () => null,
);

/**
 * Returns the function a dialog calls when it opens (true) and closes (false).
 * @returns Reporter set by the game provider; does nothing outside it.
 */
export const useReportDialogOpen = () => use(DialogOpenContext);
