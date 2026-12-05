// MUGEN CITY — fx module helper: shared small utilities.

/**
 * addRange(attr, start, count) — queue a partial upload. Ranges accumulate until the renderer
 * uploads them (it clears them itself); never clear pending ranges here or an earlier flush in
 * the same frame (clear() + emit) would be lost. Too many pending ranges → one full upload.
 */
export function addRange(attr, start, count) {
  if (attr.updateRanges.length >= 24) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, attr.array.length);
  } else attr.addUpdateRange(start, count);
  attr.needsUpdate = true;
}
