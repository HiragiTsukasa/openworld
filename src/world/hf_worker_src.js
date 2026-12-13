// MUGEN CITY — source text of the height-synthesis worker (src/world/hf_worker.js).
//
// build.mjs replaces this module at bundle time with the minified worker bundle as a string, so
// the single-file build can start workers from a Blob without loading anything. In unbundled
// runs (Node tools) it stays null and the island is generated on the calling thread only.
export const HF_WORKER_SRC = null;
