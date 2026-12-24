import { fromBase64 } from "./base64.js";
import type { KolophonDocument } from "../document/document.js";
import type { Appearance, WindowGeometry } from "../appearance.js";
import { Backdrop, BackgroundDialog } from "./background.js";
import { setupTitlebar } from "./titlebar.js";
import { applyTemplate } from "../document/template.js";
import { imageInfos, type DocImage, type ImageLink } from "../document/document.js";
import type { LinkedFile } from "./image-manager.js";
import type { LinkStatus } from "../document/image-link.js";
import type { ImageInfo } from "../engine/types.js";
import { ImageManager } from "./image-manager.js";
import { BookDialog, type BookInfo } from "./book-dialog.js";
import type { Book } from "../document/book.js";
import { FindReplace } from "./find-replace.js";
import { CoverPreview } from "./cover-preview.js";
import { PageTyping } from "./page-typing.js";
import { InlineEditor } from "./inline-editor.js";
import { ProofDialog, type ProofResult } from "./proof-dialog.js";
import { combineSpread, spreadPairs } from "../output/imposition.js";
import { parseLabeledRange } from "../document/range.js";
import type { Finding } from "../output/preflight.js";
import { DEFAULT_SETTINGS, leftBound, normalizeSettings, spreadOutput, toFormatOptions, type FontChoice, type Settings } from "../document/settings.js";
import { GlyphPanel, type GlyphVariantView } from "./glyph-panel.js";
import { SeparationsPanel } from "./separations-panel.js";
import { formatText } from "../engine/format.js";
import type { DrawPage } from "../engine/types.js";
import { unpackPage, type PackedPage } from "../engine/packed-page.js";
import { GlyphPaths, type DrawFont } from "./draw.js";
import type { ExportMessage, ExportRequest } from "./export-worker.js";
import { setupMenu } from "./menu-button.js";
import { Panes } from "./panes.js";
import { PageNav, shownLabel, type PageHeading } from "./page-nav.js";
import { Preview, type ViewMode } from "./preview.js";
import { SettingsPanel, type FontOption } from "./settings-panel.js";
import { TemplateDialog, type TemplateApi } from "./template-dialog.js";

interface TypesetResult {
  /** 組版の版。組み直すたびに増える。ページを取り寄せるときに使う。 */
  version: number;
  pageCount: number;
  /** フォントごとの 1em の大きさ。DrawItem.face の番号順（0 は本文の書体）。 */
  upems: number[];
  /** フォントごとのキー（字形の輪郭の控えを分けるため）。upems と同じ並び。 */
  fontKeys: string[];
  /** 頼んだページだけが入る（全ページは本体が持っている）。詰めた形（unpackPage で戻す）。 */
  pages: PackedPage[];
  /** まだ画面に送っていない字形の輪郭だけが入る。 */
  paths: Record<string, Record<number, string>>;
  lastPageLines: number;
  linesPerPage: number;
  charsPerLine: number;
  columns: number;
  /** ページごとの名前（前付けを別の番号にするときは i・ii…、本文は 001…）。 */
  pageLabels: string[];
  /** 本文の見出しと、それがあるページ（0始まり）。 */
  headings: PageHeading[];
  font: FontChoice;
  fontWarning?: string;
  missingChars: string[];
  mathErrors: string[];
  engineMs: number;
  /** 紙面で入力しているときの、カーソルのあるページ（なければ -1）。 */
  caretPage?: number;
}

type EpubResult = { path: string; files: number } | { error: string } | undefined;

type PdfResult = { path: string; pages: number; pdfx: boolean; standard?: "x1a" | "x4"; problems: string[] } | { error: string } | undefined;

type Opened =
  | { text: string; settings?: Settings; images?: DocImage[]; filePath: string | null; tex?: { title?: string; author?: string }; imported?: { from: string; notes: string[] } }
  | { error: string };

type IdmlResult = { path: string; pages: number; skipped: string[]; links?: number; linkDir?: string } | { error: string } | undefined;

interface Api extends TemplateApi {
  init(): Promise<{
    sample: string;
    recovery?: { doc: KolophonDocument; filePath: string | null; savedAt: string };
    opened?: Opened;
    snapshot: boolean;
    /** 起動のときに開くよう頼まれたブックのファイル。 */
    book?: string;
    autoExport: boolean;
    /** 確認用：パッケージも書き出す（--export-package）。 */
    autoPackage?: boolean;
    /** 確認用：IDML も書き出す（--export-idml）。 */
    autoIdml?: boolean;
    autoPdf?: boolean;
    autoHtml?: "single" | "chapters";
    bench: boolean;
    startPage: number;
  }>;
  listFonts(): Promise<{ list: FontOption[]; defaultChoice: FontChoice }>;
  listAllFonts(): Promise<FontOption[]>;
  typeset(text: string, settings: Settings, reset: boolean, wanted: number[], images: Record<string, ImageInfo>, caret?: [number, number]): Promise<TypesetResult>;
  pages(version: number, indices: number[]): Promise<{ pages: PackedPage[]; paths: Record<string, Record<number, string>> } | null>;
  openDocument(): Promise<Opened | undefined>;
  openPath(file: string): Promise<Opened>;
  onOpenPath(fn: (file: string) => void): void;
  saveDocument(doc: KolophonDocument, filePath: string | null, saveAs: boolean): Promise<string | undefined>;
  setDocumentState(dirty: boolean, filePath: string | null): Promise<void>;
  saveRecovery(doc: KolophonDocument, filePath: string | null, imageSet: string, imageData?: string[]): Promise<boolean>;
  clearRecovery(): Promise<void>;
  exportPdf(text: string, settings: Settings, baseName: string, images: DocImage[]): Promise<PdfResult>;
  exportEpub(text: string, settings: Settings, baseName: string, images: DocImage[]): Promise<EpubResult>;
  exportHtml(text: string, settings: Settings, baseName: string, images: DocImage[], mode: "single" | "chapters"): Promise<{ path: string; files: number } | { error: string } | undefined>;
  exportIdml(text: string, settings: Settings, baseName: string, images: DocImage[]): Promise<IdmlResult>;
  exportPackage(
    text: string,
    settings: Settings,
    baseName: string,
    images: DocImage[],
    findings: { level: "error" | "warning" | "info"; message: string }[],
  ): Promise<{ path: string; files: number; skippedFonts: { name: string; reason: string }[]; pdf?: { pages?: number; error?: string } } | { error: string } | undefined>;
  bookExportEpub(path: string, book: Book): Promise<EpubResult>;
  bookExportHtml(path: string, book: Book): Promise<{ path: string; files: number } | { error: string } | undefined>;
  bookNew(): Promise<{ path: string; book: Book } | undefined>;
  bookOpen(file?: string): Promise<{ path: string; book: Book } | { error: string } | undefined>;
  bookSave(path: string, book: Book): Promise<void>;
  bookChooseDocs(path: string): Promise<string[]>;
  bookInfo(path: string, book: Book): Promise<BookInfo>;
  bookExportPdf(path: string, book: Book): Promise<PdfResult>;
  bookCombined(path: string, book: Book): Promise<{ text: string; settings: Settings; images: DocImage[]; filePath: null }>;
  bookSync(path: string, book: Book): Promise<{ count: number } | { error: string }>;
  bookDocPath(path: string, rel: string): Promise<string>;
  listIccProfiles(): Promise<{ path: string; name: string }[]>;
  coverPreview(settings: Settings, pageCount: number, images: DocImage[]): Promise<{
    page: DrawPage;
    paths: Record<string, Record<number, string>>;
    fontKeys: string[];
    upems: number[];
    spineMm: number;
    widthMm: number;
    heightMm: number;
  }>;
  exportCover(settings: Settings, pageCount: number, baseName: string, images: DocImage[]): Promise<
    { path: string; spineMm: number; standard?: "x1a" | "x4"; problems: string[] } | { error: string } | undefined
  >;
  chooseIccProfile(): Promise<{ path: string; name: string } | { error: string } | undefined>;
  beginImages(baseName: string, zip: boolean): Promise<string | undefined>;
  linkStatus(links: (ImageLink | null)[], docPath: string | null): Promise<(LinkStatus | null)[]>;
  linkOf(file: string, docPath: string | null): Promise<ImageLink | undefined>;
  readLink(file: string, docPath: string | null): Promise<LinkedFile>;
  chooseImage(docPath: string | null, current?: string): Promise<LinkedFile | undefined>;
  pathForFile(f: File): string;
  writeImage(name: string, bytes: ArrayBuffer): Promise<void>;
  endImages(ok: boolean): Promise<void>;
  preflight(text: string, settings: Settings, target: "pdf" | "images", images: Record<string, ImageInfo>): Promise<Finding[]>;
  proof(text: string, settings: Settings, images: Record<string, ImageInfo>): Promise<ProofResult>;
  glyphVariants(font: FontChoice | null, base: string, vertical: boolean): Promise<{ upem: number; emBottom: number; font: string; variants: GlyphVariantView[] }>;
  saveSnapshot(images: ArrayBuffer[]): Promise<void>;
  closeWindow(): Promise<void>;
  getAppearance(): Promise<{ appearance: Appearance; platform: string; wallpaper: number; transparentWindow: boolean; frameless: boolean; maximized: boolean }>;
  minimizeWindow(): Promise<void>;
  requestClose(): Promise<void>;
  toggleMaximize(): Promise<void>;
  popupMenu(x: number, y: number): Promise<void>;
  onWindowTitle(fn: (t: string) => void): void;
  onWindowMaximized(fn: (m: boolean) => void): void;
  wallpaper(): Promise<number>;
  onWindowGeometry(fn: (g: WindowGeometry) => void): void;
  onWallpaperVersion(fn: (v: number) => void): void;
  setAppearance(a: Appearance): Promise<Appearance>;
  chooseBackground(kind: "image" | "video"): Promise<{ file: string; label: string } | { error: string } | undefined>;
  onCommand(fn: (command: string) => void): void;
  onProgress(fn: (p: { label: string; done: number; total: number }) => void): void;
}

declare global {
  interface Window {
    api: Api;
  }
}

const api = window.api;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const source = $<HTMLTextAreaElement>("source");
const counts = $<HTMLDivElement>("counts");
const status = $<HTMLSpanElement>("status");
const progress = $<HTMLProgressElement>("progress");
const stage = $<HTMLDivElement>("stage");

/** フォントごとの字形の輪郭（キーはフォントのキー）。 */
const glyphStores = new Map<string, GlyphPaths>();
const preview = new Preview(stage, fetchPages);
const pageNav = new PageNav(preview, (text) => setStatus(text));
const panes = new Panes(document.querySelector("main")!, $("editor-sash"), $("settings-sash"), $("settings"), $("settings-toggle"));
setupMenu($("export-more"), $("export-menu"));
const panel = new SettingsPanel($("settings"), onSettingsChanged, onPanelAction);
const imageManager = new ImageManager({
  changed: () => {
    preview.images = imageManager.bitmaps;
    preview.imagesVersion++;
    markChanged();
  },
  insertLine: (line) => insertLine(line),
  renameInText: (from, to) => {
    // ［＃画像：古い名前］・［＃画像：古い名前　全面］などの名前だけを置き換える。
    const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    source.value = source.value.replace(new RegExp(`(［＃画像[：:]\\s*)${escaped}(?=[\\s］])`, "gu"), `$1${to}`);
  },
  linkStatus: (links) => api.linkStatus(links, filePath),
  linkOf: async (file) => {
    const p = api.pathForFile(file);
    return p ? api.linkOf(p, filePath) : undefined;
  },
  readLink: (file) => api.readLink(file, filePath),
  chooseImage: (current) => api.chooseImage(filePath, current),
  notify: (text) => setStatus(text),
});
// 画像を別のソフトで直して Kolophon に戻ってきたとき、元のファイルが変わっていないかを調べる。
window.addEventListener("focus", () => imageManager.checkLinks());
panel.custom.set("images", () => imageManager.element());

// 表紙の見本と書き出し。
const coverPreview = new CoverPreview({
  load: async () => {
    const r = await api.coverPreview(settings, result?.pageCount ?? 0, imageManager.images);
    addPaths(r.paths);
    return { ...r, fonts: r.fontKeys.map((key, i) => ({ paths: storeFor(key), upem: r.upems[i] })) };
  },
  images: () => imageManager.bitmaps,
  exportPdf: () => void exportCover(),
});
panel.custom.set("cover", () => coverPreview.element());

function exportCover() {
  return withBusy(async () => {
    setStatus("表紙を書き出しています…");
    const r = await api.exportCover(settings, result?.pageCount ?? 0, baseName(), imageManager.images);
    if (!r) return setStatus("書き出しを取り消しました。");
    if ("error" in r) {
      setStatus(r.error);
      alert(r.error);
      return;
    }
    const pdfx = r.standard === "x4" ? "PDF/X-4" : "PDF/X-1a";
    if (!r.standard) setStatus(`表紙（背幅 ${r.spineMm.toFixed(1)}mm）を保存しました：${r.path}`);
    else if (r.problems.length === 0) setStatus(`表紙（背幅 ${r.spineMm.toFixed(1)}mm）は ${pdfx} の検査に通りました。保存先：${r.path}`);
    else setStatus(`表紙を保存しましたが、${pdfx} の条件を満たしていません（${r.problems.join("、")}）：${r.path}`);
  });
}

// ---- 紙面から原稿へ（DTP-15） ----

/** 原稿の line 行目（0始まり）の始まりの位置。 */
function lineStartOffset(line: number): number {
  const lines = source.value.split("\n");
  return lines.slice(0, line).reduce((s, l) => s + l.length + 1, 0);
}

const inlineEditor = new InlineEditor({
  lineText: (line) => source.value.split("\n")[line],
  replaceLine: (line, text) => {
    const start = lineStartOffset(line);
    const old = source.value.split("\n")[line] ?? "";
    source.focus();
    source.setSelectionRange(start, start + old.length);
    // execCommand を使うと、原稿欄の「元に戻す」（Ctrl+Z）で戻せる。
    document.execCommand("insertText", false, text);
    setStatus(`原稿の${line + 1}行目を直しました（Ctrl+Z で戻せます）。`);
  },
});

// 検索と置換（Ctrl+F・Ctrl+H・F3）。
const finder = new FindReplace({ source, setStatus: (text) => setStatus(text) }, $<HTMLDivElement>("source-backdrop"));
document.querySelector(".editor .assist")!.after(finder.bar);
window.addEventListener("keydown", (e) => {
  if (e.key === "F3") {
    e.preventDefault();
    finder.step(e.shiftKey ? -1 : 1);
  }
});

// 紙面に直接打って直す（カーソルを置いて打つ）。
const typing = new PageTyping(preview, {
  source,
  stage,
  vertical: () => !(settings.layoutMode === "book" && settings.book.writingMode === "horizontal"),
  setStatus: (text) => setStatus(text),
  stopped: () => ($<HTMLInputElement>("page-typing").checked = false),
});
typing.onMissing = () => scheduleTypeset(0);
preview.onShown = () => typing.render();

preview.onPick = (item, ev, double) => {
  const [line, offset] = item.src!;
  if (typing.active) {
    typing.place([line, offset]);
    return;
  }
  if (double) {
    inlineEditor.open(line, offset, ev.clientX, ev.clientY);
    return;
  }
  // クリック：原稿のその字を選び、見えるところまで送る。
  const start = lineStartOffset(line) + offset;
  source.focus();
  source.setSelectionRange(start, start + Math.max(1, [...item.text].length));
  const lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 24;
  source.scrollTop = Math.max(0, (line - 3) * lineHeight);
};
const proofDialog = new ProofDialog({
  run: () => api.proof(source.value, settings, imageInfos(imageManager.images)),
  selectInText: (line, index, length) => {
    const lines = source.value.split("\n");
    const start = lines.slice(0, line - 1).reduce((s, l) => s + l.length + 1, 0) + index;
    source.focus();
    source.setSelectionRange(start, start + length);
    // 選んだ行が見えるように、おおよその位置まで送る。
    const lineHeight = parseFloat(getComputedStyle(source).lineHeight) || 24;
    source.scrollTop = Math.max(0, (line - 3) * lineHeight);
  },
  showPage: (page) => {
    setView("single");
    preview.goTo(page);
  },
  firstPageNumber: () => settings.nombreStart,
});
document.getElementById("proof-close")!.addEventListener("click", () => ($<HTMLDialogElement>("proof-dialog")).close());
preview.images = imageManager.bitmaps;

let settings: Settings = structuredClone(DEFAULT_SETTINGS);
let filePath: string | null = null;
let dirty = false;
let result: TypesetResult | undefined;
let busy = false;
let firstTypeset = true;
/** 直近の組版で、頼んでから結果が届くまでの時間（計測用）。 */
let lastIpcMs = 0;

// ---- 文書の状態 ----

function currentDocument(): KolophonDocument {
  return { text: source.value, settings, images: imageManager.images };
}

function baseName(): string {
  if (!filePath) return "無題";
  return filePath.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, "");
}

function setDirty(value: boolean) {
  dirty = value;
  void api.setDocumentState(dirty, filePath);
}

let recoveryTimer: number | undefined;
/** 控えに書いた画像の中身と、その印。中身が変わったときだけ本体に渡す（写真の多い本で、打つたびに何十 MB も渡さないように）。 */
let recoveryImages: { data: string[]; set: string } = { data: [], set: "" };

async function saveRecovery() {
  const images = imageManager.images;
  const data = images.map((i) => i.data);
  const same = data.length === recoveryImages.data.length && data.every((d, i) => d === recoveryImages.data[i]);
  if (!same) recoveryImages = { data, set: crypto.randomUUID() };
  const { set } = recoveryImages;
  const doc = { ...currentDocument(), images: images.map((i) => ({ ...i, data: "" })) };
  if (!(await api.saveRecovery(doc, filePath, set, same ? undefined : data))) await api.saveRecovery(doc, filePath, set, data);
}

/** 控えを消す。打ったあとの控えの待ちも取りやめる（保存したあとで控えが作り直され、次の起動で復元を聞かれないように）。 */
function clearRecovery() {
  clearTimeout(recoveryTimer);
  return api.clearRecovery();
}

/** 変更のたびに増やす（保存している間に打った字を、保存済みと間違えないため）。 */
let revision = 0;
function markChanged() {
  revision++;
  if (!dirty) setDirty(true);
  // 数秒ごとに作業中の内容を控えておき、異常終了しても次の起動で戻せるようにする（NF-07）。
  clearTimeout(recoveryTimer);
  recoveryTimer = window.setTimeout(() => void saveRecovery(), 2000);
  scheduleTypeset();
}

/** images を渡さなければ（テキストを読み込んだとき）、今の画像をそのまま使う。 */
function loadDocument(text: string, s: Settings | undefined, path: string | null, isDirty = false, images?: DocImage[]) {
  source.value = text;
  if (images) void imageManager.load(images).then(() => scheduleTypeset(0));
  if (s) settings = normalizeSettings(s);
  filePath = path;
  // 前の文書で見ていたページではなく、頭から見せる。
  preview.jumpTo(0);
  panel.render(settings);
  setDirty(isDirty);
  scheduleTypeset(0);
}

// ---- 組版とプレビュー ----

let typesetTimer: number | undefined;
let typesetSeq = 0;
// 打ち終わってから組み直すまでの待ち時間。続けて打っている間は組み直さない。
function scheduleTypeset(delay = 60) {
  clearTimeout(typesetTimer);
  typesetTimer = window.setTimeout(() => void runTypeset(), delay);
}

/**
 * 本体で組んでいる最中の組版と、そのあとに頼まれた組版。組んでいる間に何度変更があっても、
 * 終わってから最新の原稿で1回だけ組み直す（本体に古い組版の頼みを溜めない）。
 * 返す Promise は、頼んだ時点の原稿を含む組版が終わったときに解決する。
 */
let typesetRunning: Promise<void> | null = null;
let typesetQueued: Promise<void> | null = null;

function runTypeset(): Promise<void> {
  if (!typesetRunning) {
    typesetRunning = typesetOnce().finally(() => {
      typesetRunning = null;
    });
    return typesetRunning;
  }
  typesetQueued ??= typesetRunning
    .catch(() => {})
    .then(() => {
      typesetQueued = null;
      return runTypeset();
    });
  return typesetQueued;
}

let lastCoverKey = "";
async function typesetOnce() {
  const seq = ++typesetSeq;
  const started = performance.now();
  const caret = typing.active ? typing.caret : undefined;
  const r = await api.typeset(source.value, settings, firstTypeset, preview.wanted(), imageInfos(imageManager.images), caret);
  lastIpcMs = performance.now() - started;
  firstTypeset = false;
  // 輪郭は、組版の結果を捨てる場合でも受け取っておく（本体は送ったものとして覚えている）。
  addPaths(r.paths);
  if (seq !== typesetSeq) return; // 組んでいる間に次の変更があった
  result = r;
  // グレースケールで書き出すときは、プレビューもグレーで見せる。
  stage.classList.toggle("gray", settings.output.color === "gray");
  source.classList.toggle("tex", settings.format.markup === "tex");
  preview.leftBound = leftBound(settings);
  preview.bleedMm = settings.advanced.bleedMm;
  updatePager();
  panel.setPageCount(r.pageCount);
  panel.setImageNames(imageManager.images.map((i) => i.name));
  // 表紙は設定とページ数（背幅）だけで決まる。本文を打つたびには組み直さない。
  const coverKey = `${JSON.stringify(settings)}|${r.pageCount}`;
  if (coverKey !== lastCoverKey) {
    lastCoverKey = coverKey;
    coverPreview.update();
  }
  // 紙面で入力しているときは、カーソルのあるページを見せる。
  if (caret && r.caretPage !== undefined && r.caretPage >= 0) preview.jumpTo(r.caretPage);
  preview.labels = r.pageLabels.map(shownLabel);
  preview.setDocument(r.version, r.pageCount, drawFonts(r), settings.nombreStart, r.pages.map(unpackPage));
  pageNav.setDocument(r.pageLabels, r.headings);
  const chars = countChars(source.value);
  counts.textContent =
    `${chars.toLocaleString()}字　${r.pageCount}ページ（最終ページ ${r.lastPageLines}行）` +
    `　${r.charsPerLine}字×${r.linesPerPage}行${r.columns > 1 ? `×${r.columns}段` : ""}　組版 ${(performance.now() - started).toFixed(0)}ms`;
  if (r.mathErrors?.length) setStatus(r.mathErrors.join(" "));
  else if (r.fontWarning) setStatus(r.fontWarning);
  else if (r.missingChars.length > 0) {
    const shown = r.missingChars.slice(0, 20).join("");
    const more = r.missingChars.length > 20 ? `ほか、全${r.missingChars.length}種類` : "";
    setStatus(`「${r.font.name}」で表示できない文字があります（空白になります）：${shown}${more}`);
  } else if (status.textContent?.includes("表示できない文字")) setStatus("");
}

/** 改行を除いた字の数（サロゲートペアは1字）。原稿を字の配列にしないで数える。 */
function countChars(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 10 && (c < 0xdc00 || c > 0xdfff)) n++;
  }
  return n;
}

function addPaths(paths: Record<string, Record<number, string>>) {
  for (const [key, glyphs] of Object.entries(paths)) storeFor(key).add(glyphs);
}

function drawFonts(r: TypesetResult): DrawFont[] {
  return r.fontKeys.map((key, i) => ({ paths: storeFor(key), upem: r.upems[i] }));
}

function storeFor(fontKey: string): GlyphPaths {
  let store = glyphStores.get(fontKey);
  if (!store) glyphStores.set(fontKey, (store = new GlyphPaths()));
  return store;
}

/** プレビューに必要なページを本体から取り寄せる。 */
async function fetchPages(version: number, indices: number[]): Promise<DrawPage[] | null> {
  const r = await api.pages(version, indices);
  if (!r || !result) return null;
  addPaths(r.paths);
  return r.pages.map(unpackPage);
}

function onSettingsChanged(s: Settings) {
  settings = s;
  // 特色や書き出しの色が変わったら、分版プレビューの版の一覧も作り直す（開いているときだけ）。
  separations.refresh();
  markChanged();
}

function onPanelAction(action: string) {
  if (action === "choose-icc") void chooseIcc();
  else if (action === "show-diff") showDiff();
  else if (action === "save-template") void templates.open(true);
  else if (action === "open-templates") void templates.open();
}

/** PDF/X-4 の印刷条件（ICC プロファイル）をファイルから選ぶ。 */
async function chooseIcc() {
  const r = await api.chooseIccProfile();
  if (!r) return;
  if ("error" in r) {
    alert(`この ICC プロファイルは使えません：${r.error}`);
    return;
  }
  panel.setIccProfiles(await api.listIccProfiles());
  settings.output.iccPath = r.path;
  panel.render(settings);
  onSettingsChanged(settings);
}

function setStatus(text: string) {
  status.textContent = text;
}

// ---- 整形の差分 ----

function showDiff() {
  const { lines } = formatText(source.value, toFormatOptions(settings));
  const body = $("diff-body");
  body.replaceChildren();
  const changed = lines.map((l, i) => ({ ...l, no: i + 1 })).filter((l) => l.after !== l.before);
  if (changed.length === 0) {
    const p = document.createElement("p");
    p.className = "hint";
    p.style.padding = "8px";
    p.textContent = "今の整形の設定では、変わる行はありません。";
    body.append(p);
  }
  for (const l of changed.slice(0, 500)) {
    const pair = document.createElement("div");
    pair.className = "pair";
    const no = document.createElement("div");
    no.className = "no";
    no.textContent = String(l.no);
    const texts = document.createElement("div");
    const del = document.createElement("del");
    del.textContent = l.before || "（空行）";
    const ins = document.createElement("ins");
    if (l.after === null) {
      ins.className = "removed";
      ins.textContent = "（この行を削除）";
    } else {
      ins.textContent = l.after || "（空行）";
    }
    texts.append(del, ins);
    pair.append(no, texts);
    body.append(pair);
  }
  $<HTMLDialogElement>("diff-dialog").showModal();
}

// ---- 入力補助（IN-06） ----

function insert(text: string, selectFrom?: number, selectTo?: number) {
  source.focus();
  const start = source.selectionStart;
  // execCommand を使うと、元に戻す（Ctrl+Z）の履歴に残る。
  document.execCommand("insertText", false, text);
  if (selectFrom !== undefined) source.setSelectionRange(start + selectFrom, start + (selectTo ?? selectFrom));
}

function selectedText(): string {
  return source.value.slice(source.selectionStart, source.selectionEnd);
}

function lineStart(): number {
  return source.value.lastIndexOf("\n", source.selectionStart - 1) + 1;
}

/** 命令の行を入れる（行の途中なら、改行してから）。 */
function insertLine(line: string) {
  const atLineStart = source.selectionStart === lineStart();
  insert(atLineStart ? `${line}
` : `
${line}
`);
}

/** 選んだ行（なければ今の行）を［＃名前］…［＃／名前］で囲む（扉・箇条書き・番号付き）。 */
function wrapLines(name: string) {
  const start = lineStart();
  const last = source.selectionEnd > source.selectionStart ? source.selectionEnd - 1 : source.selectionEnd;
  const endBreak = source.value.indexOf("\n", Math.max(last, start));
  const end = endBreak < 0 ? source.value.length : endBreak;
  const body = source.value.slice(start, end);
  const open = `［＃${name}］`;
  source.setSelectionRange(start, end);
  insert(`${open}\n${body}\n［＃／${name}］`, open.length + 1, open.length + 1 + body.length);
}

// 字形パネル：原稿欄のカーソルの字の、別の字形（異体字・字形の候補）を選ぶ。
// 分版プレビュー：入稿用 PDF で刷る版を選んで、紙面を見る。
const separations = new SeparationsPanel({
  settings: () => settings,
  stage,
  apply: (ink) => {
    preview.ink = ink;
    $("separations").setAttribute("aria-pressed", String(!!ink));
    preview.show();
  },
});
$("separations").addEventListener("click", () => separations.toggle());

const glyphPanel = new GlyphPanel({
  source,
  variants: (base) => api.glyphVariants(settings.font, base, !leftBound(settings)),
  replace: (start, end, text) => {
    source.focus();
    source.setSelectionRange(start, end);
    // execCommand を使うと、元に戻す（Ctrl+Z）の履歴に残る（input が起きて組み直される）。
    document.execCommand("insertText", false, text);
  },
});

const assists: Record<string, () => void> = {
  ruby: () => {
    const base = selectedText();
    if (base) insert(`｜${base}《》`, base.length + 2);
    else insert("｜《》", 1);
  },
  kenten: () => {
    const base = selectedText();
    if (base) insert(`｜${base}《圏》`);
    else insert("｜《圏》", 1);
  },
  glyphs: () => glyphPanel.toggle(),
  index: () => {
    // 選んだ語を索引に入れる（読みはルビから。ルビがなければ、あとで［＃索引：語（よみ）］で読みを書く）。
    const base = selectedText();
    if (base) insert(`［＃索引］${base}［＃／索引］`);
    else insert("［＃索引：（）］", 5);
  },
  dash: () => insert("――"),
  ellipsis: () => insert("……"),
  heading: () => {
    source.setSelectionRange(lineStart(), lineStart());
    insert("＃");
  },
  pagebreak: () => {
    const atLineStart = source.selectionStart === lineStart();
    insert(atLineStart ? "＝＝＝\n" : "\n＝＝＝\n");
  },
  odd: () => insertLine("［＃改丁］"),
  blankpage: () => insertLine("［＃白ページ］"),
  table: () => insertLine(["［＃表］", "| 見出し | 見出し |", "|---|---|", "| 中身 | 中身 |", "［＃／表］"].join(String.fromCharCode(10))),
  tobira: () => wrapLines("扉"),
  list: () => wrapLines("箇条書き"),
  numbered: () => wrapLines("番号付き"),
  end: () => {
    source.focus();
    source.setSelectionRange(source.value.length, source.value.length);
    source.scrollTop = source.scrollHeight;
  },
  clear: () => {
    if (!confirm("本文をすべて消します。よろしいですか？（元に戻す Ctrl+Z で戻せます）")) return;
    source.focus();
    source.select();
    document.execCommand("delete");
  },
};

// ---- ファイル ----

function confirmDiscard(): boolean {
  return !dirty || confirm("保存していない変更があります。破棄して続けますか？");
}

async function save(saveAs = false): Promise<boolean> {
  const at = revision;
  const saved = await api.saveDocument(currentDocument(), filePath, saveAs);
  if (!saved) return false;
  filePath = saved;
  // 保存している間に打った字は、まだ保存していない。
  setDirty(revision !== at);
  if (!dirty) await clearRecovery();
  setStatus(`保存しました：${saved}`);
  return true;
}

async function open(file?: string) {
  if (!confirmDiscard()) return;
  const opened = file ? await api.openPath(file) : await api.openDocument();
  if (!opened) return;
  if ("error" in opened) {
    alert(opened.error);
    return;
  }
  // 破棄すると答えた変更は、控えも消す（次の起動で復元を聞かれないように）。
  if (dirty) void clearRecovery();
  loadOpened(opened);
  if (opened.imported) {
    // IDML：読み込めなかったものがあれば知らせる。
    const notes = opened.imported.notes;
    setStatus(`InDesign（IDML）を読み込みました：${opened.imported.from}。保存すると Kolophon 文書になります。${notes.length > 0 ? `読み込めなかったもの：${notes.join("・")}` : ""}`);
    if (notes.length > 0) alert(`IDML を読み込みました。次のものは読み込んでいません。\n\n・${notes.join("\n・")}`);
    return;
  }
  setStatus(opened.filePath ? `開きました：${opened.filePath}` : "テキストを読み込みました。保存すると Kolophon 文書になります。");
}

/**
 * 開いたファイルを画面に入れる。テキストを読み込んだときは、設定は今のものを引き継ぎ、無題の文書として扱う。
 * TeX を読み込んだときは記法を TeX にし、書誌が空なら \title・\author を入れる。
 */
function loadOpened(opened: Exclude<Opened, { error: string }>) {
  if (opened.tex) {
    settings.format.markup = "tex";
    settings.bookInfo.title ||= opened.tex.title ?? "";
    settings.bookInfo.author ||= opened.tex.author ?? "";
  }
  loadDocument(opened.text, opened.tex ? settings : opened.settings, opened.filePath, opened.filePath === null, opened.images);
}

/** 新規作成：既定のテンプレートがあればその設定で、なければ標準の設定で始める。 */
async function newDocument() {
  if (!confirmDiscard()) return;
  const def = await api.getDefaultTemplate();
  startDocument(def ? def.settings : DEFAULT_SETTINGS);
  if (def) setStatus(`テンプレート「${def.name}」の設定で新しい文書を作りました。`);
}

function startDocument(from: Settings) {
  loadDocument("", structuredClone(from), null, false, []);
  void clearRecovery();
}

const templates = new TemplateDialog(api, {
  create(s) {
    if (!confirmDiscard()) return false;
    startDocument(s);
    return true;
  },
  apply(s) {
    settings = applyTemplate(settings, s);
    panel.render(settings);
    markChanged();
  },
  current: () => settings,
  status: setStatus,
  defaultChanged: (name) => panel.setDefaultTemplateName(name),
});
void api.getDefaultTemplate().then((d) => panel.setDefaultTemplateName(d?.name ?? ""));
// PDF/X-4 に使える ICC プロファイルを探しておく（起動の邪魔にならないよう、少し後で）。
setTimeout(() => void api.listIccProfiles().then((list) => panel.setIccProfiles(list)), 1500);

// ---- 書き出し ----

async function withBusy(fn: () => Promise<void>): Promise<void> {
  if (busy) {
    setStatus("書き出しの途中です。終わるまでお待ちください。");
    return;
  }
  busy = true;
  try {
    await fn();
  } finally {
    busy = false;
    progress.hidden = true;
  }
}

/**
 * 書き出す前の検査（OUT-09）。直したほうがよいこと（error・warning）があれば一覧を見せて、書き出すか聞く。
 * 知っておくとよいこと（info）だけなら、そのまま進める。
 */
async function checkBeforeExport(target: "pdf" | "images"): Promise<{ go: boolean; notes: string[] }> {
  setStatus("書き出す前の検査をしています…");
  const findings = [...(await api.preflight(source.value, settings, target, imageInfos(imageManager.images))), ...(await imageManager.linkFindings())];
  const notes = findings.filter((f) => f.level === "info").map((f) => f.message);
  const serious = findings.filter((f) => f.level !== "info");
  if (init.autoExport) {
    for (const f of findings) console.log(`[preflight] ${f.level} ${f.message}`);
    return { go: true, notes };
  }
  if (serious.length === 0) return { go: true, notes };
  const list = $("check-list");
  list.replaceChildren(
    ...findings.map((f) => {
      const li = document.createElement("li");
      li.className = f.level;
      li.textContent = f.message;
      return li;
    }),
  );
  const dialog = $<HTMLDialogElement>("check-dialog");
  dialog.returnValue = "";
  dialog.showModal();
  $("check-go").focus();
  await new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
  return { go: dialog.returnValue === "go", notes };
}

function exportPdf() {
  return withBusy(async () => {
    const check = await checkBeforeExport("pdf");
    if (!check.go) return setStatus("書き出しをやめました。");
    setStatus("PDF を書き出しています…");
    reportPdf(await api.exportPdf(source.value, settings, baseName(), imageManager.images), check.notes);
  });
}

/** HTML の書き出し（#10）：1つのファイルか、章ごとのフォルダ。中身は EPUB と同じ。 */
function exportHtml(mode: "single" | "chapters") {
  return withBusy(async () => {
    setStatus("HTML を書き出しています…");
    reportHtml(await api.exportHtml(source.value, settings, baseName(), imageManager.images, mode));
  });
}

/** HTML の書き出しの結果を、状態の欄に出す（1つのファイルなら files は 1）。 */
function reportHtml(r: { path: string; files: number } | { error: string } | undefined) {
  if (!r) return setStatus("書き出しを取り消しました。");
  if ("error" in r) {
    setStatus(r.error);
    if (!init.autoExport) alert(r.error);
    return;
  }
  setStatus(r.files === 1 ? `HTML を保存しました：${r.path}` : `HTML を書き出しました（${r.files}ファイル）：${r.path}`);
}

/** EPUB の書き出しの結果を、状態の欄に出す。 */
function reportEpub(r: EpubResult) {
  if (!r) return setStatus("書き出しを取り消しました。");
  if ("error" in r) {
    setStatus(r.error);
    alert(r.error);
    return;
  }
  setStatus(`EPUB を保存しました：${r.path}`);
}

/** パッケージ：書き出す前の検査をしてから、文書・画像・書体・入稿用 PDF・指示書を1つのフォルダにまとめる。 */
function exportPackage() {
  return withBusy(async () => {
    const check = await checkBeforeExport("pdf");
    if (!check.go) return setStatus("パッケージを作るのをやめました。");
    // 指示書に書く検査の結果（問題・注意・参考のすべて）。
    const findings = await api.preflight(source.value, settings, "pdf", imageInfos(imageManager.images));
    setStatus("パッケージを作っています…");
    const r = await api.exportPackage(source.value, settings, baseName(), imageManager.images, findings);
    if (!r) return setStatus("パッケージを作るのをやめました。");
    if ("error" in r) {
      setStatus(r.error);
      if (!init.autoExport) alert(r.error);
      return;
    }
    const skipped = r.skippedFonts.length > 0 ? `。入れなかった書体：${r.skippedFonts.map((f) => `${f.name}（${f.reason}）`).join("・")}` : "";
    const pdf = r.pdf?.error ? `。入稿用 PDF は書き出せませんでした（${r.pdf.error}）` : "";
    setStatus(`パッケージを作りました：${r.path}（${r.files}ファイル${skipped}${pdf}）`);
  });
}

/** IDML（InDesign）の書き出し。入れなかったもの（画像・目次など）を知らせる。 */
function exportIdml() {
  return withBusy(async () => {
    setStatus("IDML を書き出しています…");
    const r = await api.exportIdml(source.value, settings, baseName(), imageManager.images);
    if (!r) return setStatus("書き出しを取り消しました。");
    if ("error" in r) {
      setStatus(r.error);
      if (!init.autoExport) alert(r.error);
      return;
    }
    const skipped = r.skipped.length > 0 ? `。入れなかったもの：${r.skipped.join("・")}` : "";
    const links = r.links ? `。画像・数式${r.links}個を「${r.linkDir}」に書き出し、リンクしました` : "";
    setStatus(`IDML を書き出しました（${r.pages}ページ）：${r.path}${links}${skipped}`);
  });
}

function exportEpub() {
  return withBusy(async () => {
    setStatus("EPUB を書き出しています…");
    reportEpub(await api.exportEpub(source.value, settings, baseName(), imageManager.images));
  });
}

/** PDF の書き出しの結果を、状態の欄に出す。 */
function reportPdf(r: PdfResult, notes: string[] = []) {
  if (!r) return setStatus("書き出しを取り消しました。");
  if ("error" in r) {
    setStatus(r.error);
    alert(r.error);
    return;
  }
  const note = notes.length > 0 ? `　※${notes.join(" ")}` : "";
  const pdfx = r.standard === "x4" ? "PDF/X-4" : "PDF/X-1a";
  if (!r.pdfx) setStatus(`PDF（${r.pages}枚）を保存しました：${r.path}${note}`);
  else if (r.problems.length === 0) setStatus(`${pdfx} の検査に通りました（${r.pages}ページ）。保存先：${r.path}${note}`);
  else setStatus(`保存しましたが、${pdfx} の条件を満たしていません（${r.problems.join("、")}）：${r.path}`);
}

// ---- ブック ----

const bookDialog = new BookDialog({
  newBook: () => api.bookNew(),
  openBook: (file) => api.bookOpen(file),
  save: (path, book) => api.bookSave(path, book),
  chooseDocs: (path) => api.bookChooseDocs(path),
  info: (path, book) => api.bookInfo(path, book),
  exportPdf: (path, book) =>
    withBusy(async () => {
      setStatus("ブックを PDF に書き出しています…");
      reportPdf(await api.bookExportPdf(path, book));
    }),
  exportEpub: (path, book) =>
    withBusy(async () => {
      setStatus("ブックを EPUB に書き出しています…");
      reportEpub(await api.bookExportEpub(path, book));
    }),
  exportHtml: (path, book) =>
    withBusy(async () => {
      setStatus("ブックを HTML に書き出しています…");
      reportHtml(await api.bookExportHtml(path, book));
    }),
  openCombined: async (path, book) => {
    if (!confirmDiscard()) return;
    loadOpened(await api.bookCombined(path, book));
    setStatus("ブック全体をつないだ原稿を開きました（無題の文書）。直すときは、ブックの文書を開いて直してください。");
  },
  sync: (path, book) => api.bookSync(path, book),
  openDocument: async (path, rel) => open(await api.bookDocPath(path, rel)),
});

function exportImages() {
  if (!result) return Promise.resolve();
  const current = result;
  const { version, pageCount } = current;
  return withBusy(async () => {
    const check = await checkBeforeExport("images");
    if (!check.go) return setStatus("書き出しをやめました。");
    const name = baseName();
    const zip = settings.output.zipImages;
    const first = settings.nombreStart;
    // 書き出すページ（範囲の指定。見開きなら、範囲に入るページを含む見開き）。
    let wanted: Set<number>;
    try {
      wanted = parseLabeledRange(settings.image.range, labelsOf());
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
      return setStatus("ページの範囲を直してください。");
    }
    const spread = spreadOutput(settings, "images");
    const pairs = spread ? spreadPairs(pageCount, first, leftBound(settings)).filter((p) => [p.right, p.left].some((i) => i !== null && wanted.has(i))) : [];
    const needed = spread ? pairs.flatMap((p) => [p.right, p.left]).filter((i): i is number => i !== null) : [...wanted].sort((a, b) => a - b);
    const target = await api.beginImages(name, zip);
    if (!target) return setStatus("書き出しを取り消しました。");
    // 書き出すときだけ、要るページを本体から受け取る。
    const all = await api.pages(version, needed);
    if (!all) {
      await api.endImages(false);
      return setStatus("書き出しの準備中に原稿が変わりました。もう一度書き出してください。");
    }
    addPaths(all.paths);
    const fonts = drawFonts(current).map((f) => ({ paths: f.paths.record(), upem: f.upem }));
    const { format, dpi, jpegQuality } = settings.image;
    const ext = format === "jpeg" ? "jpg" : "png";
    // 見開きなら2ページを1枚に並べる。名前はページ番号（見開きは 002-003 のように）。
    const byIndex = new Map(all.pages.map((p) => [p.index, unpackPage(p)]));
    const get = (i: number | null) => (i === null ? null : (byIndex.get(i) ?? null));
    const pages = spread ? pairs.map((p, k) => combineSpread(get(p.right), get(p.left), k)) : needed.map((i) => byIndex.get(i)!);
    // 名前はページのノンブル（前付けを別の番号にするときは i・ii…）。見開きは読む順につなぐ（002-003）。
    const pageLabels = labelsOf();
    const lb = leftBound(settings);
    const labels = spread
      ? pairs.map((p) => (lb ? [p.left, p.right] : [p.right, p.left]).filter((i): i is number => i !== null).map((i) => pageLabels[i]).join("-"))
      : needed.map((i) => pageLabels[i]);
    // SNS 向け：4枚ずつの組（フォルダ「作品名_01」…）に分ける。
    const names = labels.map((l, k) => `${settings.image.snsGroups ? `${name}_${String(Math.floor(k / 4) + 1).padStart(2, "0")}/` : ""}${name}_${l}.${ext}`);
    // 画像は画面の裏（Worker）で描き、1枚できるごとに保存する（NF-04）。
    const worker = new Worker(new URL("./export-worker.js", import.meta.url), { type: "module" });
    progress.hidden = false;
    progress.max = pages.length;
    progress.value = 0;
    let done = 0;
    let failed = false;
    await new Promise<void>((resolve) => {
      worker.onmessage = async (e: MessageEvent<ExportMessage>) => {
        const msg = e.data;
        if (msg.type === "page") {
          await api.writeImage(msg.name, msg.bytes);
          done++;
          progress.value = done;
          setStatus(`画像を書き出しています… ${done} / ${pages.length}`);
          if (done === pages.length) resolve();
        } else if (msg.type === "error") {
          failed = true;
          setStatus(`画像の書き出しに失敗しました：${msg.message}`);
          resolve();
        }
      };
      const images = imageManager.images.map((i) => ({ name: i.name, mime: i.mime, bytes: fromBase64(i.data).buffer }));
      const credit = settings.image.credit.trim() ? { text: settings.image.credit.trim(), color: settings.textColor } : undefined;
      const req: ExportRequest = { pages, fonts, dpi, format, jpegQuality, gray: settings.output.color === "gray", names, images, credit };
      worker.postMessage(req);
    });
    worker.terminate();
    await api.endImages(!failed);
    if (!failed) {
      const kind = `${ext.toUpperCase()}・${Math.round(dpi)}dpi${settings.output.color === "gray" ? "・グレー" : ""}`;
      setStatus(`${done}枚の画像（${kind}）を${zip ? "ZIP にまとめて" : ""}保存しました：${target}`);
    }
  });
}

/** 今の組版のページの名前（組み終わっていなければ、ノンブルの開始番号からの通し番号）。 */
function labelsOf(): string[] {
  const count = result?.pageCount ?? 0;
  return result?.pageLabels?.length === count ? result.pageLabels : Array.from({ length: count }, (_, i) => String(settings.nombreStart + i).padStart(3, "0"));
}

// ---- コマンド ----

async function runCommand(command: string) {
  switch (command) {
    case "new":
      return newDocument();
    case "proof":
      return proofDialog.open();
    case "save-template":
      return templates.open(true);
    case "new-from-template":
    case "templates":
      return templates.open();
    case "book":
      return bookDialog.open();
    case "background":
      return backgroundDialog.open();
    case "find":
      return finder.open(false);
    case "replace":
      return finder.open(true);
    case "open":
      return open();
    case "save":
      await save();
      return;
    case "save-as":
      await save(true);
      return;
    case "save-and-close":
      if (await save()) await api.closeWindow();
      return;
    case "export-pdf":
      return exportPdf();
    case "export-epub":
      return exportEpub();
    case "export-html":
      return exportHtml("single");
    case "export-html-chapters":
      return exportHtml("chapters");
    case "export-idml":
      return exportIdml();
    case "export-package":
      return exportPackage();
    case "export-images":
      return exportImages();
    case "view-single":
      return setView("single");
    case "view-spread":
      return setView("spread");
    case "view-grid":
      return setView("grid");
    case "toggle-settings":
      return panes.toggleSettings();
    case "go-page":
      return pageNav.focus();
    case "zoom-in":
      return pageNav.step(1);
    case "zoom-out":
      return pageNav.step(-1);
    case "zoom-fit":
      return preview.setZoom("fit");
    case "zoom-actual":
      return preview.setZoom(1);
  }
}

function setView(mode: ViewMode) {
  preview.setMode(mode);
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    b.setAttribute("aria-checked", String(b.dataset.view === mode));
  }
}

// ---- 画面の部品をつなぐ ----

source.addEventListener("input", markChanged);
$<HTMLInputElement>("page-typing").addEventListener("change", (e) => {
  const on = (e.target as HTMLInputElement).checked;
  // 紙面での入力は1ページ表示で行う。
  if (on) setView("single");
  typing.setActive(on);
});
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-command]")) {
  b.addEventListener("click", () => void runCommand(b.dataset.command!));
}
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
  b.addEventListener("click", () => setView(b.dataset.view as ViewMode));
}
for (const b of document.querySelectorAll<HTMLButtonElement>("[data-insert]")) {
  b.addEventListener("click", () => assists[b.dataset.insert!]());
}
stage.addEventListener("modechange", () => setView("single"));
/** ページ送りのボタン：右綴じは左が「次」、左綴じは右が「次」。 */
function updatePager() {
  const next = $("next");
  const prev = $("prev");
  if (preview.leftBound) {
    next.textContent = "次 ▶";
    prev.textContent = "◀ 前";
    next.title = "次のページ（右へ）";
    prev.title = "前のページ（左へ）";
    next.parentElement!.append(next);
    next.parentElement!.prepend(prev);
  } else {
    next.textContent = "◀ 次";
    prev.textContent = "前 ▶";
    next.title = "次のページ（左へ）";
    prev.title = "前のページ（右へ）";
    next.parentElement!.prepend(next);
    next.parentElement!.append(prev);
  }
}

$("next").addEventListener("click", () => preview.next());
$("prev").addEventListener("click", () => preview.prev());
$<HTMLInputElement>("guides").addEventListener("change", (e) => {
  preview.guides = (e.target as HTMLInputElement).checked;
  preview.show();
});
stage.tabIndex = 0;
stage.addEventListener("keydown", (e) => {
  // 右綴じは左へ、左綴じ（横組み）は右へめくると次のページ。
  const forward = preview.leftBound ? "ArrowRight" : "ArrowLeft";
  const back = preview.leftBound ? "ArrowLeft" : "ArrowRight";
  // 紙面が表示欄より大きいときは、矢印は紙面を送るのに使う（ページは PageDown・PageUp で送る）。
  const wide = stage.scrollWidth > stage.clientWidth;
  if ((e.key === forward && !wide) || e.key === "PageDown") preview.next();
  else if ((e.key === back && !wide) || e.key === "PageUp") preview.prev();
  else if (e.key === "Home") preview.goTo(0);
  else if (e.key === "End") preview.goTo(Infinity);
  else return;
  e.preventDefault();
});
// Ctrl＋ホイール（タッチパッドのつまむ動きも）：マウスの下の字を動かさずに拡大・縮小する。描くのは1フレームに1回。
let wheelZoom: { factor: number; x: number; y: number } | undefined;
stage.addEventListener(
  "wheel",
  (e) => {
    if (!e.ctrlKey || preview.mode === "grid") return;
    e.preventDefault();
    const lines = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1;
    const factor = Math.exp(-Math.max(-100, Math.min(100, e.deltaY * lines)) / 500);
    if (!wheelZoom)
      requestAnimationFrame(() => {
        const w = wheelZoom!;
        wheelZoom = undefined;
        preview.setZoom((preview.zoomPercent() / 100) * w.factor, w);
      });
    wheelZoom = { factor: (wheelZoom?.factor ?? 1) * factor, x: e.clientX, y: e.clientY };
  },
  { passive: false },
);
api.onCommand((c) => void runCommand(c));
// 起動中に、ほかから文書を開くよう頼まれたとき（文書のダブルクリックなど）。
api.onOpenPath((file) => void (/\.(kolob|kolbook|tgbook)$/i.test(file) ? bookDialog.open(file) : open(file)));
api.onProgress((p) => {
  progress.hidden = false;
  progress.max = p.total;
  progress.value = p.done;
  setStatus(`${p.label}を書き出しています… ${p.done} / ${p.total}ページ`);
});

// ---- 起動 ----

const backdrop = new Backdrop();
const backgroundDialog = new BackgroundDialog(
  { get: () => api.getAppearance(), set: (a) => api.setAppearance(a), choose: (k) => api.chooseBackground(k), wallpaper: () => api.wallpaper() },
  backdrop,
);
api.onWindowGeometry((g) => backdrop.setGeometry(g));
api.onWallpaperVersion((v) => backdrop.setWallpaper(v));
void backgroundDialog.load();
// 完全な透明（Windows）では、窓の枠の代わりに題名の欄を出す。
void api.getAppearance().then((r) => {
  if (!r.frameless) return;
  setupTitlebar(
    {
      minimize: () => api.minimizeWindow(),
      toggleMaximize: () => api.toggleMaximize(),
      close: () => void api.requestClose(),
      popupMenu: (x, y) => api.popupMenu(x, y),
      onTitle: (fn) => api.onWindowTitle(fn),
      onMaximized: (fn) => api.onWindowMaximized(fn),
    },
    r.maximized,
  );
});

const init = await api.init();
panel.render(settings);
void api.listFonts().then(({ list, defaultChoice }) => panel.setFonts(list, defaultChoice.name));
panel.loadAllFonts = () => api.listAllFonts();

if (init.opened && "error" in init.opened) alert(init.opened.error);
if (init.book) void bookDialog.open(init.book);
if (init.opened && !("error" in init.opened)) {
  loadOpened(init.opened);
} else if (
  init.recovery &&
  confirm(`前回、保存せずに終了した作業があります（${new Date(init.recovery.savedAt).toLocaleString()}）。復元しますか？`)
) {
  loadDocument(init.recovery.doc.text, init.recovery.doc.settings, init.recovery.filePath, true, init.recovery.doc.images);
} else {
  if (init.recovery) void clearRecovery();
  loadDocument(init.sample, undefined, null);
}

if (init.snapshot) {
  // 確認用：組み終わるのを待ってから、3つの表示のプレビューを保存して終了する。
  await new Promise((r) => setTimeout(r, 300));
  await runTypeset();
  const shots: ArrayBuffer[] = [];
  for (const mode of ["single", "spread", "grid"] as ViewMode[]) {
    setView(mode);
    preview.goTo(init.startPage - 1);
    await new Promise((r) => setTimeout(r, 400));
    const canvas = [...stage.querySelectorAll("canvas")].find((c) => c.width > 1 && !c.classList.contains("blank"));
    if (canvas) shots.push(await (await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!)))).arrayBuffer());
  }
  if (init.bench) {
    // 原稿の真ん中に1文字足して組み直し、プレビューが描き終わるまでの時間を測る（NF-03）。
    const times: number[] = [];
    const engine: number[] = [];
    const ipc: number[] = [];
    const draw: number[] = [];
    setView("single");
    preview.goTo(Math.floor((result?.pageCount ?? 1) / 2));
    await new Promise((r) => setTimeout(r, 300));
    for (let i = 0; i < 10; i++) {
      const mid = Math.floor(source.value.length / 2);
      source.value = `${source.value.slice(0, mid)}あ${source.value.slice(mid)}`;
      const t = performance.now();
      await runTypeset();
      // プレビューの描画は、ページの受け取り（マイクロタスク）のあとに同期的に行われる。
      // 隠した窓では requestAnimationFrame が間引かれるので、setTimeout で描画の完了を待つ。
      await new Promise((r) => setTimeout(r, 0));
      times.push(performance.now() - t);
      engine.push(result!.engineMs);
      ipc.push(lastIpcMs);
      draw.push(preview.lastDrawMs);
    }
    times.sort((a, b) => a - b);
    engine.sort((a, b) => a - b);
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[5].toFixed(0);
    console.log(`[bench] 中央値 本体での組版 ${med(engine)}ms／結果が届くまで ${med(ipc)}ms／描画 ${med(draw)}ms`);
    console.log(`[bench] ${result?.pageCount}ページ 組み直し〜描画: 中央値 ${times[5].toFixed(0)}ms 最大 ${times[9].toFixed(0)}ms`);
  }
  if (init.autoExport && init.book) {
    // 確認用：--doc にブックを渡したら、ブック全体を書き出す（PDF・EPUB・HTML）。
    const opened = await api.bookOpen(init.book);
    if (opened && !("error" in opened)) {
      if (init.autoPdf) reportPdf(await api.bookExportPdf(opened.path, opened.book));
      if (init.autoPdf) console.log(`[snapshot] ${status.textContent}`);
      reportEpub(await api.bookExportEpub(opened.path, opened.book));
      console.log(`[snapshot] ${status.textContent}`);
      if (init.autoHtml) {
        reportHtml(await api.bookExportHtml(opened.path, opened.book));
        console.log(`[snapshot] ${status.textContent}`);
      }
    } else console.log(`[snapshot] ブックを開けませんでした：${opened && "error" in opened ? opened.error : ""}`);
  } else if (init.autoExport) {
    await exportPdf();
    if (init.autoPdf) console.log(`[snapshot] ${status.textContent}`);
    await exportImages();
    await exportEpub();
    console.log(`[snapshot] ${status.textContent}`);
    if (init.autoHtml) {
      await exportHtml(init.autoHtml);
      console.log(`[snapshot] ${status.textContent}`);
    }
    if (init.autoIdml) {
      await exportIdml();
      console.log(`[snapshot] ${status.textContent}`);
    }
    if (init.autoPackage) {
      await exportPackage();
      console.log(`[snapshot] ${status.textContent}`);
    }
  }
  await api.saveSnapshot(shots);
}
