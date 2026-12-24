import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { fitPanes } from "../renderer/panes.js";

describe("欄の幅", () => {
  it("はじめは原稿が窓の 32%、設定が 340px。たたむと、その分が紙面に回る", () => {
    assert.deepEqual(fitPanes(1440, { settings: 340 }, true), { editor: 461, settings: 340 });
    assert.deepEqual(fitPanes(1440, { settings: 340 }, false), { editor: 461, settings: 0 });
  });

  it("どんな幅を望んでも、紙面の欄は 320px より狭くならない（いちばん小さい窓でも）", () => {
    for (const total of [960, 1100, 1440, 2560])
      for (const open of [true, false])
        for (const want of [{ settings: 340 }, { editor: 9999, settings: 9999 }, { editor: -5, settings: -5 }, { editor: 700, settings: 600 }]) {
          const r = fitPanes(total, want, open);
          assert.ok(total - r.editor - r.settings >= 320, JSON.stringify({ total, open, want, r }));
          assert.ok(r.editor >= 240 && (!open || (r.settings >= 260 && r.settings <= 640)));
        }
  });
});
