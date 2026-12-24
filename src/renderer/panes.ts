// 原稿・紙面・設定の3つの欄の幅。境目をつかんで変え、設定欄はたためる。幅とたたんだ状態は、この PC で覚えておく。

/** 欄の幅（px）。editor がなければ、窓の幅の 32%（はじめの幅）。 */
export interface PaneWidths {
  editor?: number;
  settings: number;
}

const EDITOR_MIN = 240;
const PREVIEW_MIN = 320;
const SETTINGS_MIN = 260;
const SETTINGS_MAX = 640;
const SETTINGS_DEFAULT = 340;

/** 窓の幅（total）に収まる幅にする。紙面の欄が狭くなりすぎないよう、原稿・設定の順に縮める。 */
export function fitPanes(total: number, want: PaneWidths, showSettings: boolean): { editor: number; settings: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  const settings = showSettings ? Math.round(clamp(want.settings, SETTINGS_MIN, Math.max(SETTINGS_MIN, Math.min(SETTINGS_MAX, total - EDITOR_MIN - PREVIEW_MIN)))) : 0;
  const editor = Math.round(clamp(want.editor ?? Math.max(300, total * 0.32), EDITOR_MIN, Math.max(EDITOR_MIN, total - settings - PREVIEW_MIN)));
  return { editor, settings };
}

const KEY = "kolophon.panes";

export class Panes {
  private want: PaneWidths = { settings: SETTINGS_DEFAULT };
  private open = true;
  private frame = 0;

  constructor(
    private readonly main: HTMLElement,
    private readonly editorSash: HTMLElement,
    private readonly settingsSash: HTMLElement,
    private readonly settings: HTMLElement,
    private readonly toggleButton: HTMLElement,
  ) {
    try {
      const v = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { editor?: unknown; settings?: unknown; open?: unknown };
      if (typeof v.editor === "number") this.want.editor = v.editor;
      if (typeof v.settings === "number") this.want.settings = v.settings;
      this.open = v.open !== false;
    } catch {
      // 覚えた幅が読めなければ、はじめの幅で出す。
    }
    this.drag(editorSash, "editor", 1);
    this.drag(settingsSash, "settings", -1);
    toggleButton.addEventListener("click", () => this.toggleSettings());
    new ResizeObserver(() => this.apply()).observe(main);
    this.apply();
  }

  toggleSettings() {
    this.open = !this.open;
    this.apply();
    this.save();
  }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...this.want, open: this.open }));
    } catch {
      // 覚えられなくても、今の幅では使える。
    }
  }

  private apply() {
    const total = this.main.clientWidth;
    const now = fitPanes(total, this.want, this.open);
    this.main.style.setProperty("--editor-w", `${now.editor}px`);
    this.main.style.setProperty("--settings-w", `${now.settings}px`);
    this.settings.hidden = this.settingsSash.hidden = !this.open;
    this.toggleButton.setAttribute("aria-pressed", String(this.open));
    this.editorSash.setAttribute("aria-valuenow", String(now.editor));
    this.settingsSash.setAttribute("aria-valuenow", String(now.settings));
  }

  /** 境目：つかんで動かす・左右の矢印で動かす・ダブルクリックではじめの幅に戻す。sign は、右へ動かしたとき欄が広がるなら 1。 */
  private drag(sash: HTMLElement, pane: "editor" | "settings", sign: 1 | -1) {
    const current = () => fitPanes(this.main.clientWidth, this.want, this.open)[pane];
    const set = (width: number) => {
      this.want[pane] = width;
      // 入りきらない幅を覚えないよう、収めた幅にする。
      this.want[pane] = current();
    };
    sash.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      sash.setPointerCapture(e.pointerId);
      sash.classList.add("dragging");
      const from = { x: e.clientX, width: current() };
      const move = (ev: PointerEvent) => {
        set(from.width + (ev.clientX - from.x) * sign);
        cancelAnimationFrame(this.frame);
        this.frame = requestAnimationFrame(() => this.apply());
      };
      const end = () => {
        sash.removeEventListener("pointermove", move);
        sash.classList.remove("dragging");
        this.save();
      };
      sash.addEventListener("pointermove", move);
      sash.addEventListener("lostpointercapture", end, { once: true });
    });
    sash.addEventListener("dblclick", () => {
      if (pane === "editor") delete this.want.editor;
      else this.want.settings = SETTINGS_DEFAULT;
      this.apply();
      this.save();
    });
    sash.addEventListener("keydown", (e) => {
      const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!dir) return;
      e.preventDefault();
      set(current() + dir * sign * (e.shiftKey ? 48 : 16));
      this.apply();
      this.save();
    });
  }
}
