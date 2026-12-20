/* Konafa w Qahwa POS — core logic.
   Pure functions, no DOM. Shared by pos.html and the node tests. */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.KQCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Prices in piasters (100 piasters = 1 EGP) so no float money bugs.
  var RAW_MENU = [
    { cat: "نابلسية", name: "نابلسية ناعمة", variants: [
      ["قطعة", 6500], ["ربع كيلو", 13000], ["نص كيلو", 26000], ["كيلو", 50000],
      ["فورمة نص كيلو", 28000], ["فورمة كيلو", 56000]] },
    { cat: "نابلسية", name: "نابلسية خشنة", variants: [
      ["قطعة", 6500], ["ربع كيلو", 13000], ["نص كيلو", 26000], ["كيلو", 50000],
      ["فورمة نص كيلو", 28000], ["فورمة كيلو", 56000]] },

    { cat: "كنافة", name: "كنافة كريمة", variants: [
      ["ربع كيلو", 7500], ["نص كيلو", 15000], ["كيلو", 30000], ["فورمة كيلو", 32000]] },
    { cat: "كنافة", name: "كنافة توتيلا", variants: [["فورمة نص كيلو", 21000], ["فورمة كيلو", 40000]] },
    { cat: "كنافة", name: "كنافة بندق", variants: [["فورمة نص كيلو", 28000], ["فورمة كيلو", 50000]] },
    { cat: "كنافة", name: "كنافة فستق", variants: [["فورمة نص كيلو", 28000], ["فورمة كيلو", 50000]] },
    { cat: "كنافة", name: "كنافة مكسرات", variants: [["ربع كيلو", 11000], ["نص كيلو", 22000], ["كيلو", 44000]] },
    { cat: "كنافة", name: "كنافة لوتس", variants: [["فورمة نص كيلو", 21000], ["فورمة كيلو", 40000]] },
    { cat: "كنافة", name: "كنافة عش البلبل نوتيلا", variants: [["ربع كيلو", 10000], ["نص كيلو", 20000], ["كيلو", 40000]] },
    { cat: "كنافة", name: "كنافة عش البلبل مكسرات", variants: [["ربع كيلو", 15000], ["نص كيلو", 30000], ["كيلو", 55000]] },
    { cat: "كنافة", name: "كنافة مبرومة قشطة", variants: [["ربع كيلو", 8000], ["نص كيلو", 16000], ["كيلو", 32000]] },
    { cat: "كنافة", name: "كنافة مبرومة مكسرات", variants: [["ربع كيلو", 12000], ["نص كيلو", 24000], ["كيلو", 48000]] },

    { cat: "جلاش", name: "جلاش كنافة وقهوة كريمة", variants: [["قطعة", 6500]] },
    { cat: "جلاش", name: "جلاش كنافة وقهوة مكسرات", variants: [["قطعة", 9000]] },

    { cat: "حلويات شرقية", name: "بقلاوة مكسرات", variants: [["ربع كيلو", 11000], ["نص كيلو", 22000], ["كيلو", 44000]] },
    { cat: "حلويات شرقية", name: "جلاش مكسرات", variants: [["ربع كيلو", 9000], ["نص كيلو", 18000], ["كيلو", 36000]] },
    { cat: "حلويات شرقية", name: "جلاش كريمة", variants: [["ربع كيلو", 7500], ["نص كيلو", 15000], ["كيلو", 30000]] },
    { cat: "حلويات شرقية", name: "هريسة سادة", variants: [["ربع كيلو", 5500], ["نص كيلو", 11000], ["كيلو", 22000]] },
    { cat: "حلويات شرقية", name: "هريسة مكسرات", variants: [["ربع كيلو", 7000], ["نص كيلو", 14000], ["كيلو", 28000]] },
    { cat: "حلويات شرقية", name: "رموش الست", variants: [["ربع كيلو", 5000], ["نص كيلو", 10000], ["كيلو", 20000]] },
    { cat: "حلويات شرقية", name: "حلاوة الجبن", variants: [["ربع كيلو", 12500], ["نص كيلو", 25000], ["كيلو", 50000]] },

    { cat: "قهوة", name: "قهوة عربي", variants: [["كوباية", 3000]] },
    { cat: "قهوة", name: "قهوة تركي", variants: [["كوباية", 3000]] },
    { cat: "قهوة", name: "قهوة فرنساوي", variants: [["كوباية", 4000]] }
  ];

  var CATS = ["نابلسية", "كنافة", "جلاش", "حلويات شرقية", "قهوة"];
  var PAY = { cash: "كاش", insta: "إنستاباي" };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function normalizeMenu(list) {
    list.forEach(function (it, i) {
      if (!it.id) it.id = "i" + (i + 1);
      it.hidden = !!it.hidden;
      if (!it.cat) it.cat = "كنافة";
      it.variants = it.variants || [];
      it.variants.forEach(function (v, j) {
        if (!v.id) v.id = it.id + "v" + (j + 1);
        v.price = Math.round(v.price);
      });
    });
    return list;
  }

  function defaultMenu() {
    var list = RAW_MENU.map(function (it) {
      return {
        cat: it.cat,
        name: it.name,
        variants: it.variants.map(function (v) { return { label: v[0], price: v[1] }; })
      };
    });
    return normalizeMenu(list);
  }

  function newState(nowIso) {
    return {
      v: 1,
      menu: defaultMenu(),
      orders: [],
      days: [],
      shift: { start: nowIso || new Date().toISOString() }
    };
  }

  function menuStats(menu) {
    var items = 0, variants = 0;
    menu.forEach(function (it) { items++; variants += it.variants.length; });
    return { items: items, variants: variants };
  }

  function lineTotal(line) { return line.price * line.qty; }

  function orderTotal(lines) {
    return lines.reduce(function (s, l) { return s + lineTotal(l); }, 0);
  }

  // All money arguments and results are integer piasters.
  function calculateChange(total, tendered) {
    if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(tendered) || tendered < 0) {
      throw new Error("bad cash amount");
    }
    return Math.max(0, tendered - total);
  }

  // amount value is piasters; percent value is a percentage. Round to the nearest piastre.
  function calculateDiscount(subtotal, type, value) {
    if (!Number.isSafeInteger(subtotal) || subtotal <= 0 || !isFinite(value) || value < 0) {
      throw new Error("bad discount");
    }
    var amount;
    if (type === "amount") {
      if (!Number.isSafeInteger(value)) throw new Error("bad discount amount");
      amount = value;
    } else if (type === "percent") {
      if (value > 100) throw new Error("discount percent too high");
      amount = Math.round(subtotal * value / 100);
    } else {
      throw new Error("bad discount type");
    }
    if (amount < 0 || amount >= subtotal) throw new Error("discount must be less than subtotal");
    return amount;
  }

  function orderDiscount(o) {
    return o && o.discount && typeof o.discount === "object" ? (o.discount.amount || 0) : 0;
  }

  function orderSubtotal(o) {
    return o && Number.isSafeInteger(o.subtotal) ? o.subtotal : (o ? o.total : 0);
  }

  function totals(orders) {
    var cash = 0, insta = 0, subtotal = 0, discounts = 0;
    (orders || []).forEach(function (o) {
      if (o.pay === "insta") insta += o.total; else cash += o.total;
      subtotal += orderSubtotal(o);
      discounts += orderDiscount(o);
    });
    return { cash: cash, insta: insta, total: cash + insta, count: (orders || []).length, subtotal: subtotal, discounts: discounts };
  }

  // lines: [{itemId, name, variantId, variant, price, qty}]
  function makeLines(cart) {
    var map = {};
    (cart || []).forEach(function (l) {
      var key = l.itemId + "|" + l.variantId;
      if (!map[key]) map[key] = { itemId: l.itemId, name: l.name, variantId: l.variantId, variant: l.variant, price: l.price, qty: 0 };
      map[key].qty += l.qty;
    });
    return Object.keys(map).map(function (k) { return map[k]; });
  }

  function addOrder(state, opts) {
    var lines = makeLines(opts.lines);
    if (!lines.length) throw new Error("empty order");
    if (opts.pay !== "cash" && opts.pay !== "insta") throw new Error("bad pay method");
    lines.forEach(function (l) {
      if (!(l.qty > 0)) throw new Error("bad qty");
      if (!(l.price >= 0)) throw new Error("bad price");
    });
    var subtotal = orderTotal(lines);
    var discount = null;
    var discountAmount = 0;
    if (opts.discount && opts.discount.value > 0) {
      discountAmount = calculateDiscount(subtotal, opts.discount.type, opts.discount.value);
      discount = { type: opts.discount.type, value: opts.discount.value, amount: discountAmount };
    }
    var total = subtotal - discountAmount;
    if (total <= 0) throw new Error("zero total");
    var order = {
      id: "o" + (opts.now || new Date().toISOString()) + "-" + Math.random().toString(36).slice(2, 7),
      ts: opts.now || new Date().toISOString(),
      pay: opts.pay,
      lines: clone(lines),
      subtotal: subtotal,
      discount: discount,
      total: total
    };
    state.orders.push(order);
    return order;
  }

  function undoLast(state) {
    return state.orders.length ? state.orders.pop() : null;
  }

  function removeOrder(state, id) {
    var i = state.orders.findIndex(function (o) { return o.id === id; });
    if (i < 0) return null;
    return state.orders.splice(i, 1)[0];
  }

  function itemStats(orders) {
    var map = {};
    (orders || []).forEach(function (o) {
      o.lines.forEach(function (l) {
        var key = l.name + " · " + l.variant;
        if (!map[key]) map[key] = { name: l.name, variant: l.variant, qty: 0, total: 0 };
        map[key].qty += l.qty;
        map[key].total += lineTotal(l);
      });
    });
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.total - a.total || b.qty - a.qty; });
  }

  function closeDay(state, nowIso) {
    var end = nowIso || new Date().toISOString();
    var t = totals(state.orders);
    var day = {
      id: "d" + end,
      start: state.shift.start,
      end: end,
      cash: t.cash,
      insta: t.insta,
      subtotal: t.subtotal,
      discounts: t.discounts,
      total: t.total,
      count: t.count,
      items: itemStats(state.orders),
      orders: clone(state.orders)
    };
    state.days.push(day);
    state.orders = [];
    state.shift = { start: end };
    return day;
  }

  // ---------- formatting ----------

  function fmtNum(n) {
    var neg = n < 0;
    n = Math.abs(n);
    var whole = Math.floor(n / 100);
    var cents = n % 100;
    var s = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
    if (cents) s += "." + (cents < 10 ? "0" + cents : cents);
    return (neg ? "-" : "") + s;
  }

  function fmtEGP(piasters) { return fmtNum(Math.round(piasters)) + " ج"; }

  var MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];

  function pad(n) { return n < 10 ? "0" + n : String(n); }

  function fmtDate(iso) {
    var d = new Date(iso);
    return d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
  }

  function fmtTime(iso) {
    var d = new Date(iso);
    var h = d.getHours(), m = d.getMinutes();
    var suffix = h < 12 ? "ص" : "م";
    var h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ":" + pad(m) + " " + suffix;
  }

  function sameLocalDay(a, b) {
    var d1 = new Date(a), d2 = new Date(b);
    return d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth() && d1.getDate() === d2.getDate();
  }

  function reportText(day) {
    var discountTotal = day.discounts || 0;
    var subtotal = Number.isSafeInteger(day.subtotal) ? day.subtotal : day.total + discountTotal;
    var out = [];
    out.push("تقفيل يوم " + fmtDate(day.end));
    out.push("من " + fmtTime(day.start) + " لـ " + fmtTime(day.end));
    out.push("");
    if (discountTotal > 0) {
      out.push("قبل الخصم: " + fmtEGP(subtotal));
      out.push("الخصومات: -" + fmtEGP(discountTotal));
    }
    out.push("كاش: " + fmtEGP(day.cash));
    out.push("إنستاباي: " + fmtEGP(day.insta));
    out.push("الإجمالي: " + fmtEGP(day.total));
    out.push("عدد الطلبات: " + day.count);
    if (day.orders && day.orders.some(function (o) { return orderDiscount(o) > 0; })) {
      out.push("");
      out.push("خصم كل طلب:");
      day.orders.forEach(function (o, i) {
        if (orderDiscount(o) > 0) out.push("- طلب " + (i + 1) + ": -" + fmtEGP(orderDiscount(o)) + " · بعد الخصم " + fmtEGP(o.total));
      });
    }
    if (day.items && day.items.length) {
      out.push("");
      out.push("الأصناف:");
      day.items.slice(0, 12).forEach(function (it) {
        out.push("- " + it.name + " (" + it.variant + ") × " + it.qty + " = " + fmtEGP(it.total));
      });
    }
    return out.join("\n");
  }

  return {
    CATS: CATS,
    PAY: PAY,
    defaultMenu: defaultMenu,
    newState: newState,
    normalizeMenu: normalizeMenu,
    menuStats: menuStats,
    lineTotal: lineTotal,
    orderTotal: orderTotal,
    calculateChange: calculateChange,
    calculateDiscount: calculateDiscount,
    totals: totals,
    makeLines: makeLines,
    addOrder: addOrder,
    undoLast: undoLast,
    removeOrder: removeOrder,
    itemStats: itemStats,
    closeDay: closeDay,
    fmtNum: fmtNum,
    fmtEGP: fmtEGP,
    fmtDate: fmtDate,
    fmtTime: fmtTime,
    sameLocalDay: sameLocalDay,
    reportText: reportText,
    clone: clone
  };
});
