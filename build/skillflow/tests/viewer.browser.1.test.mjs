import os from "node:os";
const CORES_THAT_RUN_FOUR_CHROMES_WITHOUT_TIMEOUTS = 8;
const SHARDS = process.env.CHECK_PART || os.availableParallelism() >= CORES_THAT_RUN_FOUR_CHROMES_WITHOUT_TIMEOUTS ? 4 : 1, SHARD = Number(/\.(\d)\.test\.mjs$/.exec(import.meta.filename)[1]) - 1;
if (SHARD < SHARDS) { globalThis.skillflowShard = [SHARD, SHARDS]; await import("./viewer.browser.suite.mjs"); }
