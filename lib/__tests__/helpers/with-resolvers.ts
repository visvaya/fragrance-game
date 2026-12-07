// Stand-in for Promise.withResolvers (ES2024): the compiler library stays at ES2022, the level of
// the browsers Next 16 supports, so tests take the same helper.

/** A promise with the functions that settle it. */
export type Deferred<T> = {
  readonly promise: Promise<T>;
  readonly reject: (reason?: unknown) => void;
  readonly resolve: (value: T | PromiseLike<T>) => void;
};

/** A promise together with its resolve and reject functions. */
export function withResolvers<T>(): Deferred<T> {
  let settlers: Omit<Deferred<T>, "promise"> | undefined;
  const promise = new Promise<T>((resolve, reject) => {
    settlers = { reject, resolve };
  });
  if (settlers === undefined)
    throw new Error("a Promise executor runs synchronously");
  return { ...settlers, promise };
}
