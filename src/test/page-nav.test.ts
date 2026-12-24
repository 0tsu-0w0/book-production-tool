import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_SETTINGS } from "../document/settings.js";
import { Face, typesetLazy } from "../engine/index.js";
import { FontService } from "../fonts/service.js";
import { findPage, headingAt, shownLabel } from "../renderer/page-nav.js";

describe("ページへの移動", () => {
  it("番号はノンブルとして読む（頭の 0・全角・大文字のローマ数字でもよい）。範囲の外・字は -1", () => {
    const labels = ["i", "ii", "001", "002", "003"];
    assert.equal(findPage("2", labels), 3);
    assert.equal(findPage(" ００３ ", labels), 4);
    assert.equal(findPage("II", labels), 1);
    // ノンブルにない番号は、頭から数えたページ。
    assert.equal(findPage("5", labels), 4);
    for (const t of ["", "0", "6", "-1", "1.5", "あ"]) assert.equal(findPage(t, labels), -1, t);
    assert.equal(shownLabel("007"), "7");
    assert.equal(shownLabel("0"), "0");
  });

  it("ノンブルが途中から始まる本は、その番号で移る。同じ番号が2つあれば、今のページに近いほう", () => {
    assert.equal(findPage("12", ["010", "011", "012"]), 2);
    const twice = ["001", "002", "003", "001", "002", "003"];
    assert.equal(findPage("2", twice, 0), 1);
    assert.equal(findPage("2", twice, 5), 4);
  });

  it("今のページがある見出しを選ぶ（まだなければ -1、同じページに2つあれば最初のもの）", () => {
    const h = (page: number) => ({ level: 1 as const, text: "", page });
    const list = [h(1), h(3), h(3), h(8)];
    assert.deepEqual([0, 1, 2, 3, 5, 9].map((p) => headingAt(list, p)), [-1, 0, 0, 1, 2, 3]);
  });

  it("組版の結果に、見出しとそのページが入る（目次の項目は入らない）", () => {
    const r = typesetLazy("［＃目次］\n＝＝＝\n＃第一章\n本文。\n＃＃一節\n本文。\n＝＝＝\n＃第二章\n本文。", structuredClone(DEFAULT_SETTINGS), new Face(new FontService().load(null).bytes));
    assert.deepEqual(r.headings.map((x) => [x.level, x.text]), [[1, "第一章"], [2, "一節"], [1, "第二章"]]);
    assert.equal(r.headings[0].page, r.headings[1].page);
    assert.ok(r.headings[2].page > r.headings[0].page);
  });
});
