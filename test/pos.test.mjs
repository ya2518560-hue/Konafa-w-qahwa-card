import test from "node:test";
import assert from "node:assert/strict";
import "../pos/core.js";

const C = globalThis.KQCore;
const LINES = [{ itemId: "i1", name: "كنافة كريمة", variantId: "i1v1", variant: "نص كيلو", price: 10003, qty: 1 }];

function freshState() {
  return C.newState("2026-12-20T02:00:00.000Z");
}

test("cash change uses integer piasters and never shows a negative change", () => {
  assert.equal(C.calculateChange(18000, 20000), 2000);
  assert.equal(C.calculateChange(18000, 18000), 0);
  assert.equal(C.calculateChange(18000, 17500), 0);
  assert.throws(() => C.calculateChange(-1, 100), /bad cash amount/);
});

test("amount discount is stored in the order and totals reconcile", () => {
  const state = freshState();
  const discount = { type: "amount", value: 500 };
  const order = C.addOrder(state, { lines: LINES, pay: "cash", discount, now: "2026-12-20T02:01:00.000Z" });
  discount.value = 9000;

  assert.equal(order.subtotal, 10003);
  assert.deepEqual(order.discount, { type: "amount", value: 500, amount: 500 });
  assert.equal(order.total, 9503);
  assert.deepEqual(C.totals(state.orders), {
    cash: 9503, insta: 0, total: 9503, count: 1, subtotal: 10003, discounts: 500
  });
});

test("percentage discount rounds a non-divisible result to the nearest piastre", () => {
  assert.equal(C.calculateDiscount(10003, "percent", 10), 1000);
  assert.equal(C.calculateDiscount(10003, "percent", 33.33), 3334);

  const state = freshState();
  const order = C.addOrder(state, { lines: LINES, pay: "insta", discount: { type: "percent", value: 10 } });
  assert.equal(order.subtotal, 10003);
  assert.equal(order.discount.amount, 1000);
  assert.equal(order.total, 9003);
  assert.deepEqual(C.totals(state.orders), {
    cash: 0, insta: 9003, total: 9003, count: 1, subtotal: 10003, discounts: 1000
  });
});

test("discount must be less than the subtotal", () => {
  assert.throws(() => C.calculateDiscount(10000, "amount", 10000), /less than subtotal/);
  assert.throws(() => C.calculateDiscount(10000, "percent", 100), /less than subtotal/);
  assert.throws(() => C.calculateDiscount(10000, "percent", 101), /too high/);
});

test("closed-day report keeps the recorded discount snapshot and reconciles net sales", () => {
  const state = freshState();
  const discount = { type: "percent", value: 10 };
  const order = C.addOrder(state, { lines: LINES, pay: "cash", discount, now: "2026-12-20T02:01:00.000Z" });
  discount.value = 70;
  state.draftDiscount = { type: "amount", value: "7000" };

  const day = C.closeDay(state, "2026-12-20T03:00:00.000Z");
  assert.equal(day.subtotal, 10003);
  assert.equal(day.discounts, 1000);
  assert.equal(day.total, 9003);
  assert.equal(day.cash, 9003);
  assert.equal(day.insta, 0);
  assert.equal(day.orders[0].discount.value, 10);
  assert.equal(day.orders[0].discount.amount, 1000);
  assert.match(C.reportText(day), /قبل الخصم: 100\.03 ج/);
  assert.match(C.reportText(day), /الخصومات: -10 ج/);
  assert.match(C.reportText(day), /الإجمالي: 90\.03 ج/);

  C.addOrder(state, { lines: LINES, pay: "cash", discount: { type: "amount", value: 200 } });
  assert.equal(day.orders[0].discount.amount, 1000);
  assert.equal(day.total, 9003);
  assert.equal(state.orders[0].total, 9803);
});

test("orders without a discount keep the existing price and total behavior", () => {
  const state = freshState();
  const order = C.addOrder(state, { lines: LINES, pay: "cash" });
  assert.equal(order.subtotal, 10003);
  assert.equal(order.discount, null);
  assert.equal(order.total, 10003);
  const day = C.closeDay(state, "2026-12-20T03:00:00.000Z");
  assert.doesNotMatch(C.reportText(day), /الخصومات/);
});
