import { describe, expect, it, vi } from "vitest";

import { getRequestUser } from "../request-user";
import { createClient } from "../server";

const { endRequest } = vi.hoisted(() => ({
  endRequest: { reset: (): void => undefined },
}));

// React's cache() memoizes only inside a server render; stand in for it with a memo that
// `endRequest.reset()` clears, as the end of a request does.
vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  cache: <Args extends unknown[], Result>(
    function_: (...args: Args) => Result,
  ) => {
    let memo: { value: Result } | undefined;
    endRequest.reset = () => {
      memo = undefined;
    };
    return (...args: Args) => (memo ??= { value: function_(...args) }).value;
  },
}));

vi.mock("../server", () => ({ createClient: vi.fn() }));

describe("getRequestUser", () => {
  it("returns the client, the checked user and the auth error", async () => {
    const authError = new Error("expired");
    const getUser = vi
      .fn()
      .mockResolvedValueOnce({ data: { user: { id: "u1" } }, error: null })
      .mockResolvedValueOnce({ data: { user: null }, error: authError });
    const client = { auth: { getUser } };
    vi.mocked(createClient).mockResolvedValue(client as never);

    expect(await getRequestUser()).toEqual({
      error: null,
      supabase: client,
      user: { id: "u1" },
    });
    endRequest.reset();
    expect(await getRequestUser()).toEqual({
      error: authError,
      supabase: client,
      user: null,
    });
  });

  it("reads the user once for all callers of one request", async () => {
    endRequest.reset();
    const getUser = vi
      .fn()
      .mockResolvedValue({ data: { user: { id: "u1" } }, error: null });
    vi.mocked(createClient).mockClear();
    vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never);

    const [first, second] = await Promise.all([
      getRequestUser(),
      getRequestUser(),
    ]);

    expect(first).toBe(second);
    expect(createClient).toHaveBeenCalledTimes(1);
  });
});
