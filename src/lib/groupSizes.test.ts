// Çalıştırma: node --test src/lib/groupSizes.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { planSizesAfterRemoval } from "./groupSizes.ts";

test("sol modül kapanınca alanı terminal alır, sağ modül korunur", () => {
  // [sessions 250][terminal 900][modules 320] → sessions kapanır
  assert.deepEqual(planSizesAfterRemoval([250, 900, 320], 0, [false, true, false]), [1150, 320]);
});

test("sağ modül kapanınca alanı terminal alır", () => {
  assert.deepEqual(planSizesAfterRemoval([250, 900, 320], 2, [false, true, false]), [250, 1220]);
});

test("merkez yoksa üstteki komşu alır", () => {
  assert.deepEqual(planSizesAfterRemoval([200, 300, 400], 1, [false, false, false]), [500, 400]);
});

test("merkez yoksa ve ilk çocuk silinirse alttaki komşu alır", () => {
  assert.deepEqual(planSizesAfterRemoval([200, 300, 400], 0, [false, false, false]), [500, 400]);
});

test("birden çok merkezde en yakını alır", () => {
  assert.deepEqual(planSizesAfterRemoval([500, 100, 200, 500], 2, [true, false, false, true]), [500, 100, 700]);
});

test("toplam ölçü korunur", () => {
  const out = planSizesAfterRemoval([120, 340, 560, 780], 1, [false, false, true, false]);
  assert.equal(out.reduce((a, b) => a + b, 0), 1800);
});
