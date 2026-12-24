import type { Preview, Zoom } from "./preview.js";

// プレビューの下の欄：ページの番号を打って移る・見出しへ移る・拡大と縮小。
// ページの番号は、紙面のノンブルと同じもの（前付けを別に数えるときは i・ii…）で見せ、同じもので打てる。

export interface PageHeading {
  level: 1 | 2;
  text: string;
  /** ページ（0始まり）。 */
  page: number;
}

/** 選べる倍率（%）。100 は実寸。 */
export const ZOOM_STEPS = [25, 50, 75, 100, 125, 150, 200, 300, 400];

/** ページの名前（001・i など）から、画面に出す番号の字にする。 */
export const shownLabel = (label: string) => label.replace(/^0+(?=\d)/, "");

/**
 * 打った字のページを探す（0始まり。なければ -1）。番号はノンブルとして読み、同じ番号が2つあれば今のページに近いほう。
 * その番号のノンブルがなければ、頭から数えたページ（1始まり）として読む。全角の数字・大文字のローマ数字でもよい。
 */
export function findPage(text: string, labels: readonly string[], current = 0): number {
  const t = text.normalize("NFKC").trim().toLowerCase();
  if (!t) return -1;
  const want = shownLabel(t);
  let best = -1;
  labels.forEach((l, i) => {
    if (shownLabel(l).toLowerCase() === want && (best < 0 || Math.abs(i - current) < Math.abs(best - current))) best = i;
  });
  if (best >= 0) return best;
  const n = /^\d+$/.test(t) ? Number(t) : 0;
  return n >= 1 && n <= labels.length ? n - 1 : -1;
}

/** 今のページがある見出し（そのページまでに出た、最後の見出し）の番号。まだなければ -1。 */
export function headingAt(headings: readonly PageHeading[], page: number): number {
  let at = -1;
  headings.forEach((h, i) => {
    if (h.page <= page) at = i;
  });
  // 同じページに見出しがいくつかあれば、そのページの最初のもの。
  while (at > 0 && headings[at].page === page && headings[at - 1].page === page) at--;
  return at;
}

export class PageNav {
  private labels: string[] = [];
  private headings: PageHeading[] = [];
  private headingKey = "";
  /** 「ページはありません」を状態の欄に出しているか。 */
  private missed = false;
  private readonly input: HTMLInputElement;
  private readonly total: HTMLElement;
  private readonly jump: HTMLSelectElement;
  private readonly zoom: HTMLSelectElement;
  private readonly out: HTMLButtonElement;
  private readonly in: HTMLButtonElement;

  constructor(
    private readonly preview: Preview,
    private readonly setStatus: (text: string) => void,
  ) {
    const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
    this.input = $("page-input");
    this.total = $("page-total");
    this.jump = $("heading-jump");
    this.zoom = $("zoom");
    this.out = $("zoom-out");
    this.in = $("zoom-in");

    this.input.addEventListener("focus", () => this.input.select());
    this.input.addEventListener("blur", () => this.update());
    this.input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") this.input.blur();
      if (e.key !== "Enter" || e.isComposing) return;
      e.preventDefault();
      const page = findPage(this.input.value, this.labels, preview.page);
      if (page < 0) {
        this.setStatus(`「${this.input.value}」というページはありません（${shownLabel(this.labels[0] ?? "")}〜${shownLabel(this.labels.at(-1) ?? "")}）。`);
        this.missed = true;
        this.input.select();
        return;
      }
      // 前に出した「ページはありません」を消す。
      if (this.missed) this.setStatus("");
      this.missed = false;
      preview.goTo(page);
      this.input.value = shownLabel(this.labels[page]);
      this.input.select();
    });
    this.jump.addEventListener("change", () => {
      const h = this.headings[Number(this.jump.value)];
      if (h) preview.goTo(h.page);
    });
    this.zoom.addEventListener("change", () => preview.setZoom(this.zoom.value === "fit" ? "fit" : Number(this.zoom.value) / 100));
    this.out.addEventListener("click", () => this.step(-1));
    this.in.addEventListener("click", () => this.step(1));
    preview.onChanged = () => this.update();
  }

  /** ページの番号の欄を選ぶ（「ページへ移動」）。 */
  focus() {
    this.input.focus();
  }

  /** 1段大きく・小さくする（今の倍率の次の段へ）。 */
  step(dir: 1 | -1) {
    const now = Math.round(this.preview.zoomPercent());
    const next = dir > 0 ? ZOOM_STEPS.find((z) => z > now) : ZOOM_STEPS.findLast((z) => z < now);
    if (next) this.preview.setZoom(next / 100);
  }

  setDocument(labels: string[], headings: PageHeading[]) {
    this.labels = labels;
    this.headings = headings;
    // 見出しが変わったときだけ、選ぶ欄を作り直す（打つたびに作り直さない）。
    const key = headings.map((h) => `${h.level}${h.text}`).join("\n");
    if (key !== this.headingKey) {
      this.headingKey = key;
      this.jump.replaceChildren(new Option("見出しへ…", "-1"), ...headings.map((h, i) => new Option(`${h.level === 2 ? "　" : ""}${h.text}`, String(i))));
    }
    this.jump.hidden = headings.length === 0;
    this.update();
  }

  /** 今のページと倍率を、欄に出す。 */
  private update() {
    const { preview } = this;
    const shown = preview.shownPages().map((i) => shownLabel(this.labels[i] ?? ""));
    // 打っている途中の字は消さない。
    if (document.activeElement !== this.input) this.input.value = shown.join("・");
    this.input.disabled = this.labels.length === 0;
    this.total.textContent = `/ ${this.labels.length || "–"}`;
    this.total.title = `全${this.labels.length}ページ`;
    this.jump.value = String(headingAt(this.headings, preview.shownPages().at(-1) ?? 0));
    this.updateZoom();
  }

  private updateZoom() {
    const { preview } = this;
    const grid = preview.mode === "grid";
    const now = Math.round(preview.zoomPercent());
    const value: Zoom = preview.zoom;
    this.zoom.disabled = this.out.disabled = this.in.disabled = grid;
    const steps = value === "fit" || ZOOM_STEPS.includes(now) ? ZOOM_STEPS : [...ZOOM_STEPS, now].sort((a, b) => a - b);
    const key = `${steps.length}|${now}`;
    if (this.zoom.dataset.key !== key) {
      this.zoom.dataset.key = key;
      this.zoom.replaceChildren(new Option(`全体 ${now}%`, "fit"), ...steps.map((z) => new Option(`${z}%`, String(z))));
    }
    this.zoom.value = value === "fit" ? "fit" : String(now);
    if (grid) return;
    this.out.disabled = now <= ZOOM_STEPS[0];
    this.in.disabled = now >= ZOOM_STEPS[ZOOM_STEPS.length - 1];
  }
}
