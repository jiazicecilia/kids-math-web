"use strict";

const assert = require("assert");
const { clampDailyGoal, resolveDailyTask } = require("../app-state.js");

assert.strictEqual(clampDailyGoal(20), 20);
assert.strictEqual(clampDailyGoal(4), 5);
assert.strictEqual(clampDailyGoal(21), 20);

const nextDay = resolveDailyTask("2026-09-10", 20, {
  date: "2026-09-09",
  goal: 20,
  done: 20,
  rewarded: true,
  bonusDone: 5,
  bonusRewarded: true,
  stickerAwarded: true
});
assert.deepStrictEqual(nextDay, {
  date: "2026-09-10",
  goal: 20,
  done: 0,
  rewarded: false,
  bonusDone: 0,
  bonusRewarded: false,
  stickerAwarded: false
});

const sameDay = resolveDailyTask("2026-09-10", 6, {
  date: "2026-09-10",
  goal: 20,
  done: 13,
  rewarded: false,
  bonusDone: 0,
  bonusRewarded: false,
  stickerAwarded: false
});
assert.strictEqual(sameDay.goal, 20);
assert.strictEqual(sameDay.done, 13);

console.log("app-state tests passed");
