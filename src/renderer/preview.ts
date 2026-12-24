import type { DrawItem, DrawPage } from "../engine/types.js";
import type { InkPreview } from "./ink-preview.js";
import { canvasSize, drawPage, type DrawFont } from "./draw.js";

// プレビュー（OUT-01）。1ページ・見開き・一覧の3つの表示を切り替える。
// 全ページは本体（main）が持っていて、ここには表示に必要なページだけを取り寄せる。

export type ViewMode = "single" | "spread" | "grid";

/** 倍率：fit は紙面の全体が入る大きさ。数は実寸に対する倍率（1 が実寸）。 */
export type Zoom = "fit" | number;

/** 実寸のときの、1pt の画面の大きさ（CSS の px。96px が 1インチ）。 */
const ACTUAL = 96 / 72;
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 4;
/** キャンバスの画素の上限。大きく拡大したときは、これを超えないよう粗く描いて引き延ばす（メモリを使いすぎないように）。 */
const MAX_PIXELS = 40_000_000;

/** ページを取り寄せる。組み直しで版が変わっていたら null。 */
export type PageFetcher = (version: number, indices: number[]) => Promise<DrawPage[] | null>;

const MM_PT = 72 / 25.4;

/**
 * (x, y)（pt）にいちばん近い、原稿の位置を持つ字。字の原点はベースラインにあるので、
 * 字面の中心をベースラインから 0.38em 上とみなす。1字分より遠ければ選ばない。
 */
export function pickItem(page: DrawPage, x: number, y: number): DrawItem | undefined {
  let best: DrawItem | undefined;
  let bestD = Infinity;
  for (const it of page.items) {
    if (!it.src) continue;
    const cx = it.rotate ? it.x - it.size * 0.38 : it.x + (it.size * (it.font === "horiz" ? Math.max(1, [...it.text].length) * 0.5 : 1)) / 2;
    const cy = it.rotate ? it.y + it.size / 2 : it.y - it.size * 0.38;
    const d = Math.hypot(cx - x, cy - y);
    if (d < bestD) {
      bestD = d;
      best = it;
    }
  }
  return best && bestD <= best.size * 0.9 ? best : undefined;
}

export class Preview {
  mode: ViewMode = "single";
  guides = false;
  /** 文書の画像（名前で引く）。 */
  images = new Map<string, CanvasImageSource>();
  /** 左綴じ（横組み）：見開きの左に偶数ページ、右に奇数ページを置く。 */
  leftBound = false;
  /** 仕上がり線と塗り足しを見せるときの塗り足しの幅（mm）。 */
  bleedMm = 3;
  /** 分版プレビュー（選んだ版だけで刷った見え方）。null なら画面の色のまま。 */
  ink: InkPreview | null = null;
  /** 紙面の字をクリック・ダブルクリックしたとき（原稿のその場所を開く。DTP-15）。 */
  onPick?: (item: DrawItem, ev: MouseEvent, double: boolean) => void;
  /** キャンバスごとに、描いたページと縮尺を覚えておく（クリックした字を探すため）。 */
  private readonly drawn = new WeakMap<HTMLCanvasElement, { page: DrawPage; cssScale: number; bleed: number }>();
  private version = 0;
  private pageCount = 0;
  private readonly cache = new Map<number, DrawPage>();
  private fonts: DrawFont[] = [];
  private current = 0;
  /** 1ページ目のページ番号。見開きの組み合わせ（偶数ページが右）を決めるのに使う。 */
  private firstNumber = 1;
  /** ページの大きさ（どのページも同じ）。 */
  private pageSize = { width: 297.64, height: 419.53 };
  private observer: IntersectionObserver | undefined;
  private showSeq = 0;
  /** 1ページ・見開きの倍率。 */
  zoom: Zoom = "fit";
  /** 見せているページ・表示・倍率が変わったとき（下の欄の番号と倍率を直す）。 */
  onChanged?: () => void;

  constructor(
    private readonly stage: HTMLElement,
    private readonly fetchPages: PageFetcher,
  ) {
    // 表示欄の大きさは、変わったときだけ受け取って覚えておく。描くたびに測ると、そのつどレイアウトをやり直させてしまう。
    // 窓や欄の大きさが変わったら、その大きさで描き直す。
    new ResizeObserver((entries) => {
      const box = entries[entries.length - 1].borderBoxSize[0];
      if (!box) return;
      const changed = this.stageSize !== undefined && (this.stageSize.width !== box.inlineSize || this.stageSize.height !== box.blockSize);
      this.stageSize = { width: box.inlineSize, height: box.blockSize };
      if (changed && this.mode !== "grid") this.show();
    }).observe(stage);
  }

  /** 表示欄の大きさ（px）。ResizeObserver が最初に知らせるまでは測る。 */
  private stageSize: { width: number; height: number } | undefined;

  /** 組み直しの結果を受け取る。initial は、組み直しと一緒に届いたページ。 */
  setDocument(version: number, pageCount: number, fonts: DrawFont[], firstNumber: number, initial: DrawPage[]) {
    this.version = version;
    this.pageCount = pageCount;
    this.fonts = fonts;
    this.firstNumber = firstNumber;
    this.cache.clear();
    for (const p of initial) this.cache.set(p.index, p);
    if (initial[0]) this.pageSize = { width: initial[0].width, height: initial[0].height };
    this.current = Math.min(this.current, Math.max(0, pageCount - 1));
    this.show();
  }

  /** 今の表示で必要なページ（前後のページも少し先読みする）。組み直しを頼むときに一緒に送ってもらう。 */
  wanted(): number[] {
    if (this.mode === "grid") return [];
    const [a, b] = this.mode === "spread" ? this.spreadPair() : [this.current, this.current];
    return [a - 2, a - 1, a, b, b + 1, b + 2].filter((i) => i >= 0);
  }

  setMode(mode: ViewMode) {
    this.mode = mode;
    this.toStart = true;
    this.show();
  }

  /** 今のページ（0始まり）。 */
  get page(): number {
    return this.current;
  }

  /** 見せているページ（見開きなら2つ）。 */
  shownPages(): number[] {
    return (this.mode === "spread" ? this.spreadPair() : [this.current]).filter((i) => i >= 0 && i < this.pageCount);
  }

  /** 今の倍率（実寸を 100 とする）。 */
  zoomPercent(): number {
    return (this.scale() / ACTUAL) * 100;
  }

  /** 倍率を変える。at（画面の座標）を渡すと、そこにある字を動かさずに拡大・縮小する。なければ表示欄の真ん中。 */
  setZoom(zoom: Zoom, at?: { x: number; y: number }) {
    if (this.mode === "grid") return;
    const next = zoom === "fit" ? zoom : Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
    if (next === this.zoom) return;
    const box = this.stage.getBoundingClientRect();
    const p = at ?? { x: box.left + this.stage.clientWidth / 2, y: box.top + this.stage.clientHeight / 2 };
    const paper = this.stage.firstElementChild?.getBoundingClientRect();
    this.anchor = paper?.width ? { ...p, fx: (p.x - paper.left) / paper.width, fy: (p.y - paper.top) / paper.height } : undefined;
    this.zoom = next;
    this.show();
  }

  /** 拡大・縮小のあとも同じ所に置く点（画面の座標と、紙面の中での割合）。 */
  private anchor: { x: number; y: number; fx: number; fy: number } | undefined;
  /** 次に描いたら、読み始めの隅（縦組みは右上、横組みは左上）から見せる。 */
  private toStart = false;

  /** 描いたあとの表示位置を決める。 */
  private place() {
    const paper = this.stage.firstElementChild?.getBoundingClientRect();
    if (this.anchor && paper) {
      const { x, y, fx, fy } = this.anchor;
      this.stage.scrollLeft += paper.left + paper.width * fx - x;
      this.stage.scrollTop += paper.top + paper.height * fy - y;
    } else if (this.toStart) {
      this.stage.scrollTop = 0;
      this.stage.scrollLeft = this.leftBound ? 0 : this.stage.scrollWidth;
    }
    this.anchor = undefined;
    this.toStart = false;
  }

  /** 画面の点が表示欄の外にあれば、見える所まで送る（紙面で入力しているときのカーソル）。送ったら true。 */
  reveal(x: number, y: number): boolean {
    const box = this.stage.getBoundingClientRect();
    const margin = 48;
    const over = (v: number, from: number, to: number) => (v < from + margin ? v - from - margin : v > to - margin ? v - to + margin : 0);
    const { scrollLeft, scrollTop } = this.stage;
    this.stage.scrollLeft += over(x, box.left, box.left + this.stage.clientWidth);
    this.stage.scrollTop += over(y, box.top, box.top + this.stage.clientHeight);
    return this.stage.scrollLeft !== scrollLeft || this.stage.scrollTop !== scrollTop;
  }

  /** 次のページ（縦書きの本では左へめくる）。 */
  next() {
    this.goTo(this.current + (this.mode === "spread" ? (this.isRightPage(this.current) ? 2 : 1) : 1));
  }

  prev() {
    this.goTo(this.current - (this.mode === "spread" ? (this.isRightPage(this.current) ? 1 : 2) : 1));
  }

  goTo(index: number) {
    const to = Math.max(0, Math.min(this.pageCount - 1, index));
    if (to !== this.current) this.toStart = true;
    this.current = to;
    if (this.mode === "grid") this.markCurrent(true);
    else this.show();
  }

  /** 次に表示するページを決める（描くのは次の setDocument・show のとき）。 */
  jumpTo(index: number) {
    this.current = Math.max(0, index);
  }

  /** 1ページ表示で今描いているページ（紙面で入力するときに使う）。 */
  currentPage(): DrawPage | undefined {
    return this.mode === "single" && this.singleCanvas?.isConnected ? this.drawn.get(this.singleCanvas)?.page : undefined;
  }

  /** ページの座標（pt）を、画面の座標（px）にする。1ページ表示のときだけ。 */
  toClient(x: number, y: number): { x: number; y: number; pxPerPt: number } | undefined {
    const canvas = this.singleCanvas;
    const d = canvas?.isConnected ? this.drawn.get(canvas) : undefined;
    if (!canvas || !d) return undefined;
    const box = canvas.getBoundingClientRect();
    const scale = d.cssScale;
    return { x: box.left + (x + d.bleed) * scale, y: box.top + (y + d.bleed) * scale, pxPerPt: scale };
  }

  /** 1ページ表示でページを描き直したとき（紙面で入力するときのカーソルを置き直す）。 */
  onShown?: () => void;

  /** 見開きの先に来るページか（偶数ページ。右綴じでは右、左綴じでは左に置く）。 */
  private isRightPage(index: number): boolean {
    return (this.firstNumber + index) % 2 === 0;
  }

  /** 今のページを含む見開きの [右ページ, 左ページ]。 */
  private spreadPair(): [number, number] {
    const right = this.isRightPage(this.current) ? this.current : this.current - 1;
    return [right, right + 1];
  }

  /** 足りないページを取り寄せる。取り寄せている間に組み直しがあれば false。 */
  private async ensure(indices: number[]): Promise<boolean> {
    const missing = indices.filter((i) => i >= 0 && i < this.pageCount && !this.cache.has(i));
    if (missing.length === 0) return true;
    const version = this.version;
    const pages = await this.fetchPages(version, missing);
    if (!pages || version !== this.version) return false;
    for (const p of pages) this.cache.set(p.index, p);
    return true;
  }

  show() {
    const seq = ++this.showSeq;
    this.observer?.disconnect();
    this.gridSeq++;
    this.stage.classList.toggle("grid", this.mode === "grid");
    if (this.pageCount === 0) {
      this.stage.replaceChildren();
      this.onChanged?.();
      return;
    }
    if (this.mode === "grid") {
      this.showGrid();
      return;
    }
    const needed = this.mode === "spread" ? this.spreadPair() : [this.current];
    void this.ensure(this.wanted()).then((ok) => {
      if (!ok || seq !== this.showSeq) return;
      if (this.mode === "spread") this.showSpread(needed as [number, number]);
      else this.showSingle();
      this.place();
      this.onChanged?.();
      this.onShown?.();
    });
  }

  /** 今の表示の縮尺（1pt を何 px にするか）。 */
  private scale(): number {
    return this.zoom === "fit" ? this.fitScale(this.mode === "spread" ? 2 : 1) : this.zoom * ACTUAL;
  }

  private fitScale(pagesAcross: number): number {
    const bleed = this.guides ? this.bleedMm * MM_PT : 0;
    const w = (this.pageSize.width + bleed * 2) * pagesAcross;
    const h = this.pageSize.height + bleed * 2;
    const box = this.stageSize ?? this.stage.getBoundingClientRect();
    return Math.max(0.2, Math.min((box.width - 40) / w, (box.height - 40) / h));
  }

  /** reuse を渡すと、そのキャンバスに描き直す（大きさが同じなら画素の領域を作り直さずに済む）。 */
  private makeCanvas(page: DrawPage, cssScale: number, reuse?: HTMLCanvasElement): HTMLCanvasElement {
    const canvas = reuse ?? this.pickable(document.createElement("canvas"));
    const dpr = window.devicePixelRatio || 1;
    const bleedPt = this.guides ? this.bleedMm * MM_PT : 0;
    const css = { width: (page.width + bleedPt * 2) * cssScale, height: (page.height + bleedPt * 2) * cssScale };
    const coarse = Math.min(1, Math.sqrt(MAX_PIXELS / (css.width * css.height * dpr * dpr)));
    const opts = { pxPerPt: cssScale * dpr * coarse, bleedPt, guides: this.guides, images: this.images, ink: this.ink };
    const size = canvasSize(page, opts);
    if (canvas.width !== size.width) canvas.width = size.width;
    if (canvas.height !== size.height) canvas.height = size.height;
    canvas.style.width = `${coarse < 1 ? css.width : size.width / dpr}px`;
    canvas.style.height = `${coarse < 1 ? css.height : size.height / dpr}px`;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", `${this.firstNumber + page.index}ページ`);
    drawPage(canvas.getContext("2d")!, page, this.fonts, opts);
    this.drawn.set(canvas, { page, cssScale, bleed: bleedPt });
    return canvas;
  }

  /** キャンバスで字を選べるようにする。 */
  private pickable(canvas: HTMLCanvasElement): HTMLCanvasElement {
    const handler = (double: boolean) => (ev: MouseEvent) => {
      const d = this.drawn.get(canvas);
      if (!d || !this.onPick) return;
      const x = ev.offsetX / d.cssScale - d.bleed;
      const y = ev.offsetY / d.cssScale - d.bleed;
      const item = pickItem(d.page, x, y);
      if (item) this.onPick(item, ev, double);
    };
    canvas.addEventListener("click", handler(false));
    canvas.addEventListener("dblclick", handler(true));
    return canvas;
  }

  /** 直近の描画にかかった時間（計測用）。 */
  lastDrawMs = 0;

  /** 1ページ表示のキャンバス。編集のたびの描き直しで使い回す。 */
  private singleCanvas: HTMLCanvasElement | undefined;

  private showSingle() {
    const page = this.cache.get(this.current);
    if (!page) return;
    const t = performance.now();
    const scale = this.scale();
    const key = this.drawKey(page, scale);
    const drawn = this.singleCanvas && this.drawn.get(this.singleCanvas);
    if (key && drawn && this.singleCanvas!.dataset.drawn === key) {
      // 中身も描き方も同じ（ほかのページを直したとき）：描き直さず、ページだけ新しいものにする。
      drawn.page = page;
    } else {
      this.singleCanvas = this.makeCanvas(page, scale, this.singleCanvas);
      if (key) this.singleCanvas.dataset.drawn = key;
      else delete this.singleCanvas.dataset.drawn;
    }
    if (this.stage.firstChild !== this.singleCanvas || this.stage.childNodes.length !== 1) this.stage.replaceChildren(this.singleCanvas!);
    this.lastDrawMs = performance.now() - t;
  }

  private showSpread([rightIndex, leftIndex]: [number, number]) {
    const scale = this.scale();
    const box = document.createElement("div");
    box.className = "spread";
    // 右綴じでは見開きの先のページ（偶数）を右に、左綴じでは左に置く。
    for (const index of this.leftBound ? [rightIndex, leftIndex] : [leftIndex, rightIndex]) {
      const page = this.cache.get(index);
      if (page) {
        box.append(this.makeCanvas(page, scale));
      } else {
        const blank = document.createElement("canvas");
        blank.className = "blank";
        blank.style.width = `${this.pageSize.width * scale}px`;
        blank.style.height = `${this.pageSize.height * scale}px`;
        box.append(blank);
      }
    }
    this.stage.replaceChildren(box);
  }

  /** 画像の中身が変わったときに増やす（描いた絵を使い回さないように）。 */
  imagesVersion = 0;
  private readonly inkIds = new WeakMap<object, number>();
  private inkCount = 0;
  /** 描いた絵を使い回してよいかの鍵：ページの中身の指紋と、描き方（縮尺・仕上がり線・分版・画像）。指紋がなければ使い回さない。 */
  private drawKey(page: DrawPage & { sig?: string }, scale: number): string | undefined {
    if (!page.sig) return undefined;
    let ink = 0;
    if (this.ink) {
      if (!this.inkIds.has(this.ink)) this.inkIds.set(this.ink, ++this.inkCount);
      ink = this.inkIds.get(this.ink)!;
    }
    return `${page.sig}|${scale}|${this.guides ? this.bleedMm : -1}|${ink}|${this.imagesVersion}|${window.devicePixelRatio || 1}`;
  }

  /** 一覧の図（ページの番号で引く）。組み直しても同じページ数なら使い回し、古い縮小図を出したまま描き直す。 */
  private gridFigures: HTMLElement[] = [];
  /** 一覧の図を並べる箱。右綴じの本は、紙面と同じく右から左へ並べる。 */
  private readonly gridBox = document.createElement("div");
  /** 一覧に出すページの番号（紙面のノンブルと同じもの）。 */
  labels: string[] = [];

  /** 一覧で、今のページに印を付ける。scroll なら見える所まで送る。 */
  private markCurrent(scroll: boolean) {
    this.gridBox.querySelector("[aria-current]")?.removeAttribute("aria-current");
    const fig = this.gridFigures[this.current];
    fig?.setAttribute("aria-current", "page");
    if (scroll) fig?.scrollIntoView({ block: "nearest" });
    this.onChanged?.();
  }

  private gridSeq = 0;
  private gridSize = "";

  private showGrid() {
    // 見えているページだけを取り寄せて描く。何百ページあっても最初の表示を速くするため。
    // 描くのは1ページずつ、合間に入力やスクロールを通す（まとめて描くと画面が止まる）。
    const thumbScale = 150 / this.pageSize.width;
    const seq = ++this.gridSeq;
    const pending = new Set<number>();
    let running = false;
    const pump = async () => {
      running = true;
      while (pending.size > 0 && seq === this.gridSeq) {
        // 近い順（番号の小さい順）に、少しずつ取り寄せる。
        const batch = [...pending].sort((x, y) => x - y).slice(0, 4);
        if (!(await this.ensure(batch)) || seq !== this.gridSeq) break;
        for (const i of batch) {
          pending.delete(i);
          const page = this.cache.get(i);
          const fig = this.gridFigures[i];
          if (page && fig) {
            // 中身の指紋と描き方が前に描いたときと同じなら、描き直さない（組み直しても変わらないページ）。
            const key = this.drawKey(page, thumbScale);
            if (!key || fig.dataset.drawn !== key) {
              fig.querySelector("canvas")?.replaceWith(this.makeCanvas(page, thumbScale));
              if (key) fig.dataset.drawn = key;
              else delete fig.dataset.drawn;
              await new Promise((r) => setTimeout(r, 0));
            }
          }
          if (seq !== this.gridSeq) break;
        }
      }
      running = false;
    };
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          pending.add(Number((e.target as HTMLElement).dataset.index));
          this.observer!.unobserve(e.target);
        }
        if (pending.size > 0 && !running) void pump();
      },
      { root: this.stage, rootMargin: "300px" },
    );

    const sizeKey = `${this.pageSize.width}x${this.pageSize.height}`;
    this.gridBox.className = "grid-pages";
    this.gridBox.dir = this.leftBound ? "ltr" : "rtl";
    if (this.gridFigures.length !== this.pageCount || this.gridSize !== sizeKey) {
      this.gridFigures = [];
      this.gridSize = sizeKey;
      for (let index = 0; index < this.pageCount; index++) {
        const fig = document.createElement("figure");
        fig.dataset.index = String(index);
        fig.tabIndex = 0;
        const placeholder = document.createElement("canvas");
        placeholder.width = 1;
        placeholder.height = 1;
        placeholder.style.aspectRatio = `${this.pageSize.width} / ${this.pageSize.height}`;
        const caption = document.createElement("figcaption");
        fig.append(placeholder, caption);
        const open = () => {
          this.current = index;
          this.stage.dispatchEvent(new CustomEvent("modechange", { detail: "single" }));
        };
        fig.addEventListener("click", open);
        fig.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") open();
        });
        this.gridFigures.push(fig);
      }
      this.gridBox.replaceChildren(...this.gridFigures);
    }
    const opening = this.stage.firstChild !== this.gridBox;
    if (opening) this.stage.replaceChildren(this.gridBox);
    this.gridFigures.forEach((fig, index) => {
      const caption = fig.querySelector("figcaption")!;
      const n = this.labels[index] ?? String(this.firstNumber + index);
      if (caption.textContent !== n) caption.textContent = n;
      this.observer!.observe(fig);
    });
    // 一覧を開いたときは、今のページの所から見せる。
    this.markCurrent(opening);
  }
}
