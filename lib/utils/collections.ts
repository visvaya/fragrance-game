// Stand-ins for Array#toSorted (ES2023) and Map.groupBy (ES2024). The browsers Next 16 supports
// start at Firefox 111, Chrome 111 and Safari 16.4, which lack them, so the code stays at ES2022.

/**
 * A sorted copy of the items; the input is left as it is.
 * @param items - Items to sort.
 * @param compare - Order of two items; without it, the default string order of `Array#sort`.
 */
export function sortedCopy<T>(
  items: readonly T[],
  compare?: (a: T, b: T) => number,
): T[] {
  const copy = [...items];
  // eslint-disable-next-line fp/no-mutating-methods -- sorts a copy this function owns; toSorted is outside the browser target
  copy.sort(compare);
  return copy;
}

/**
 * Items grouped by key, groups in the order their first item appears, items in input order.
 * @param items - Items to group.
 * @param keyOf - Key of an item.
 */
export function groupBy<T, K>(
  items: readonly T[],
  keyOf: (item: T) => K,
): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}
