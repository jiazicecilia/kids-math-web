"use strict";

const assert = require("assert");
const { clampDailyGoal, resolveDailyTask, dailyIndex, nextSticker } = require("../app-state.js");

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

const stickers = Array.from({ length: 10 }, (_, id) => ({ id }));
const collected = [3, 7];
let previous;
for (let day = 1; day <= 62; day += 1) {
  const date = new Date(Date.UTC(2026, 11, day)).toISOString().slice(0, 10);
  const mission = dailyIndex(date, 5);
  if (previous !== undefined) assert.equal(mission, (previous + 1) % 5);
  previous = mission;
  const sticker = nextSticker(date, stickers, collected);
  if (collected.length === 10) assert.equal(sticker, null);
  else {
    assert.ok(!collected.includes(sticker.id));
    collected.push(sticker.id);
  }
}
assert.equal(new Set(collected).size, 10);

console.log("app-state tests passed");
