import { MasterEditor } from "./master-editor.js";
import { KINSOKU_PRESETS } from "../engine/kinsoku.js";
import { MOJIKUMI_PRESETS } from "../engine/spacing.js";
import { SPOT_LIST_ID, SpotEditor, updateSpotList } from "./spot-editor.js";
import { PageStructureEditor } from "./page-structure-editor.js";
import { StyleEditor } from "./style-editor.js";
import {
  CUSTOM_PRESET,
  DEFAULT_SETTINGS,
  FREE_TRIM,
  TRIM_SIZES,
  bookGeometry,
  FONT_SIZES_PT,
  LINE_GAPS_PERCENT,
  PAPER_COLORS,
  PRESETS,
  RECOMMENDED_FORMAT,
  TEXT_COLORS,
  fitBookToWritingMode,
  customGrid,
  CUSTOM_PAPER,
  TOC_LEADERS,
  PAPERS,
  paperThickness,
  spineWidthMm,
  spotInks,
  type FontChoice,
  type Settings,
} from "../document/settings.js";

// 右側の設定欄。項目の一覧（SECTIONS）から入力部品を作り、変更を Settings に書き戻す。

export interface FontOption extends FontChoice {
  cff: boolean;
}

type Path = string;
type Opt = [value: string, label: string];

/** 約物の組み方が JIS 準拠か（文字組みアキ量を使うとき）。 */
const isJis = (s: Settings) => s.typography.mode === "jis";
/** 禁則を自分で決めるか。 */
const isCustomKinsoku = (s: Settings) => s.kinsoku === "custom";

type Field =
  | { kind: "select"; path: Path; label: string; options: Opt[] | ((s: Settings) => Opt[]); numeric?: boolean; when?: (s: Settings) => boolean }
  | { kind: "check"; path: Path; label: string; when?: (s: Settings) => boolean }
  | { kind: "number"; path: Path; label: string; min: number; max: number; step: number; unit?: string; when?: (s: Settings) => boolean }
  | { kind: "text"; path: Path; label: string; placeholder?: string; multiline?: boolean; when?: (s: Settings) => boolean }
  | { kind: "color"; path: Path; label: string; palette: [string, string][] }
  | { kind: "font" }
  | { kind: "styles" }
  | { kind: "pages" }
  | { kind: "custom"; id: string }
  | { kind: "masters" }
  | { kind: "spots" }
  | { kind: "info"; render: (s: Settings) => string | null; tone?: "warning"; when?: (s: Settings) => boolean }
  | { kind: "button"; label: string; action: string; when?: (s: Settings) => boolean };

interface Section {
  title: string;
  open?: boolean;
  fields: Field[];
}

const DECORATIONS: Opt[] = [
  ["none", "使用しない"],
  ["double-line", "二本線"],
  ["top-bottom-line", "上下線"],
  ["gradient", "上下グラデ"],
  ["dots", "・・"],
  ["circle-m", "●●（中）"],
  ["diamond-m", "◆◆（中）"],
  ["square-m", "■■（中）"],
  ["circle-l", "●●（大）"],
  ["diamond-l", "◆◆（大）"],
  ["square-l", "■■（大）"],
];

const DPI_OPTIONS: Opt[] = [
  ["152.4", "Web公開用（630×888px）"],
  ["300", "印刷用 300dpi"],
  ["350", "印刷用 350dpi"],
  ["600", "印刷用 600dpi"],
];

const HEAD_SOURCES: Opt[] = [
  ["none", "なし"],
  ["book-title", "書名"],
  ["chapter", "章題（大見出し）"],
  ["section", "節題（中見出し。なければ章題）"],
];

/** 今の総ページ数（背幅の表示に使う。組版のたびに画面から知らされる）。 */
let pageCount = 0;

const isSimple = (s: Settings) => s.layoutMode === "simple";
const isBook = (s: Settings) => s.layoutMode === "book";
const isCustom = (s: Settings) => isSimple(s) && s.preset === CUSTOM_PRESET;

/** 版面の大きさと四方の余白の表示。余白が足りなければ警告にする。 */
function bookInfo(s: Settings): string {
  const g = bookGeometry(s.book);
  const mm = (v: number) => `${v.toFixed(1)}mm`;
  return `版面 ${mm(g.blockWidthMm)}×${mm(g.blockHeightMm)}　天 ${mm(g.top)}・地 ${mm(g.bottom)}・ノド ${mm(g.gutter)}・小口 ${mm(g.foreEdge)}`;
}

function bookWarning(s: Settings): string | null {
  if (!isBook(s)) return null;
  const g = bookGeometry(s.book);
  const tight = Object.entries({ 天: g.top, 地: g.bottom, ノド: g.gutter, 小口: g.foreEdge }).filter(([, v]) => v < 5);
  if (tight.length === 0) return null;
  const over = tight.filter(([, v]) => v < 0).map(([k]) => k);
  if (over.length > 0) return `版面がページからはみ出しています（${over.join("・")}）。字数・行数・余白を見直してください。`;
  return `余白が 5mm 未満です（${tight.map(([k]) => k).join("・")}）。断裁で文字が切れるおそれがあります。`;
}

function sections(): Section[] {
  return [
    {
      title: "字組",
      open: true,
      fields: [
        {
          kind: "select",
          path: "layoutMode",
          label: "組み方",
          options: [
            ["simple", "かんたん（文庫・参照元と同じ字組）"],
            ["book", "詳しく（判型と版面を決める）"],
          ],
        },
        { kind: "select", path: "preset", label: "本文の字組", options: [...Object.keys(PRESETS), CUSTOM_PRESET].map((p) => [p, p]), when: isSimple },
        { kind: "select", path: "book.trim", label: "判型", options: [...Object.entries(TRIM_SIZES).map(([k, [w, h]]): Opt => [k, `${k}（${w}×${h}mm）`]), [FREE_TRIM, "自由に決める"]], when: isBook },
        {
          kind: "select",
          path: "book.writingMode",
          label: "組み方向",
          options: [
            ["vertical", "縦組み（右綴じ）"],
            ["horizontal", "横組み（左綴じ）"],
          ],
          when: isBook,
        },
        {
          kind: "select",
          path: "book.punctuation",
          label: "句読点（横組み）",
          options: [
            ["、。", "、。（ふつう）"],
            ["，。", "，。（公用文など）"],
            ["，．", "，．（理工書など）"],
          ],
          when: (s) => isBook(s) && s.book.writingMode === "horizontal",
        },
        { kind: "check", path: "book.hyphenation", label: "行末の英単語をハイフンで分ける（英語）", when: (s) => isBook(s) && s.book.writingMode === "horizontal" },
        {
          kind: "info",
          render: (s) => (isBook(s) && s.book.writingMode === "horizontal" ? "横組みでは、半角の英数字は半角のまま組み、数字は縦中横にしません。" : null),
        },
        { kind: "number", path: "book.widthMm", label: "仕上がりの幅", min: 50, max: 400, step: 1, unit: "mm", when: (s) => isBook(s) && s.book.trim === FREE_TRIM },
        { kind: "number", path: "book.heightMm", label: "仕上がりの高さ", min: 50, max: 400, step: 1, unit: "mm", when: (s) => isBook(s) && s.book.trim === FREE_TRIM },
        { kind: "number", path: "book.fontSizePt", label: "文字サイズ", min: 6, max: 24, step: 0.25, unit: "pt", when: isBook },
        { kind: "number", path: "book.charsPerLine", label: "字数（1段）", min: 5, max: 80, step: 1, unit: "字", when: isBook },
        { kind: "number", path: "book.linesPerPage", label: "行数（1段）", min: 1, max: 60, step: 1, unit: "行", when: isBook },
        { kind: "number", path: "book.lineGapPercent", label: "行送り", min: 110, max: 300, step: 1, unit: "%", when: isBook },
        { kind: "select", path: "book.columns", label: "段数", numeric: true, options: [["1", "1段"], ["2", "2段"], ["3", "3段"], ["4", "4段"]], when: isBook },
        { kind: "number", path: "book.columnGapChars", label: "段間", min: 0.5, max: 10, step: 0.5, unit: "字", when: (s) => isBook(s) && s.book.columns > 1 },
        { kind: "select", path: "book.position", label: "版面の位置", options: [["top-gutter", "天とノドの余白で決める"], ["center", "ページの中央"]], when: isBook },
        { kind: "number", path: "book.topMm", label: "天（上の余白）", min: 0, max: 100, step: 0.5, unit: "mm", when: (s) => isBook(s) && s.book.position === "top-gutter" },
        { kind: "number", path: "book.gutterMm", label: "ノド（綴じ側の余白）", min: 0, max: 100, step: 0.5, unit: "mm", when: (s) => isBook(s) && s.book.position === "top-gutter" },
        { kind: "info", when: isBook, render: bookInfo },
        { kind: "info", tone: "warning", render: bookWarning },
        { kind: "check", path: "chapterStartsOdd", label: "大見出し（＃）を奇数ページから始める（改丁）" },
        { kind: "number", path: "custom.marginXMm", label: "左右の余白", min: 3, max: 30, step: 0.5, unit: "mm", when: isCustom },
        { kind: "number", path: "custom.marginYMm", label: "上下の余白", min: 3, max: 40, step: 0.5, unit: "mm", when: isCustom },
        { kind: "select", path: "custom.fontSizePt", label: "文字サイズ", numeric: true, options: FONT_SIZES_PT.map((v) => [String(v), `${v}pt`]), when: isCustom },
        { kind: "select", path: "custom.lineGapPercent", label: "行間", numeric: true, options: LINE_GAPS_PERCENT.map((v) => [String(v), `${v}%`]), when: isCustom },
        {
          kind: "info",
          when: isCustom,
          render: (s) => {
            const g = customGrid(s.custom);
            return `${g.charsPerLine}字×${g.linesPerPage}行＝${g.charsPerLine * g.linesPerPage}字／ページ`;
          },
        },
        {
          kind: "select",
          path: "kinsoku",
          label: "行頭禁則",
          options: [
            ["strong", "強い（小書きの仮名を含む）"],
            ["weak", "弱い"],
            ["none", "なし"],
            ["custom", "自分で決める"],
          ],
        },
        // 禁則を自分で決める（InDesign の禁則処理セットにあたる）。字を並べて書く。
        { kind: "text", path: "kinsokuCustom.start", label: "行頭に置かない字", multiline: true, when: isCustomKinsoku },
        { kind: "text", path: "kinsokuCustom.end", label: "行末に置かない字", when: isCustomKinsoku },
        { kind: "text", path: "kinsokuCustom.hang", label: "行末からはみ出させてよい字（ぶら下げ）", when: isCustomKinsoku },
        { kind: "text", path: "kinsokuCustom.noBreak", label: "分離禁止（この字どうしの間では改行しない）", placeholder: "例：―…‥", when: isCustomKinsoku },
        {
          kind: "info",
          when: isCustomKinsoku,
          render: () => "ここに並べた字だけで禁則を組みます（詳細設定の「足す」字は使いません）。ぶら下げは「行末の句読点をぶら下げる」を入れたときだけです。",
        },
        { kind: "button", label: "強い禁則の字に戻す", action: "kinsoku-strong", when: isCustomKinsoku },
        { kind: "button", label: "弱い禁則の字に戻す", action: "kinsoku-weak", when: isCustomKinsoku },
        { kind: "check", path: "hanging", label: "行末の句読点をぶら下げる" },
        { kind: "select", path: "headingBlankAfter", label: "見出しの後の空行", numeric: true, options: [["0", "なし"], ["1", "1行"], ["2", "2行"]] },
      ],
    },
    {
      title: "約物とルビ",
      fields: [
        {
          kind: "select",
          path: "typography.mode",
          label: "約物の組み方",
          options: [
            ["grid", "ベタ組み（すべて全角。参照元と同じ）"],
            ["jis", "JIS 準拠（約物の詰め・両端揃え）"],
          ],
        },
        {
          kind: "info",
          when: (s) => s.typography.mode === "jis",
          render: () => "続く約物（」「・。」など）の間を半角にし、禁則で短くなった行は字間を広げて行末をそろえます。ルビが親文字より長いときは、前後の仮名に掛けるか親文字の字間を空けます。",
        },
        {
          kind: "select",
          path: "typography.lineHeadBracket",
          label: "行頭の始め括弧（段落の途中の行）",
          options: [["full", "全角"], ["half", "半角（天付き）"]],
          when: (s) => s.typography.mode === "jis",
        },
        {
          kind: "select",
          path: "typography.lineEndPunct",
          label: "行末の終わり括弧・句読点",
          options: [["full", "全角（アキを残す）"], ["half", "半角（行末約物半角）"]],
          when: (s) => s.typography.mode === "jis",
        },
        { kind: "check", path: "typography.oikomi", label: "行頭禁則は、まず約物を詰めて前の行に入れる（追い込み）", when: (s) => s.typography.mode === "jis" },
        { kind: "check", path: "typography.rubyOverhang", label: "長いルビを前後の仮名に掛ける", when: (s) => s.typography.mode === "jis" },
        // ルビの位置（InDesign のルビの位置と間隔にあたる）。ベタ組みでも使う。
        {
          kind: "select",
          path: "typography.rubyAlign",
          label: "ルビの揃え",
          options: [["121", "1-2-1（短いルビは親文字に均等に配る）"], ["center", "中付き（詰めて中央に）"], ["shoulder", "肩付き（詰めて親文字の頭から）"]],
        },
        {
          kind: "select",
          path: "typography.rubySide",
          label: "ルビの側",
          options: [["right", "右（横組みでは上）"], ["left", "左（横組みでは下）"]],
        },
        { kind: "number", path: "typography.rubyGap", label: "ルビを親文字から離す量（負なら近づける）", min: -0.3, max: 0.5, step: 0.05, unit: "字" },
        { kind: "number", path: "typography.rubyShift", label: "ルビを行の向きにずらす量（正なら下・横組みでは右へ）", min: -1, max: 1, step: 0.05, unit: "字" },
        // 文字組みアキ量（InDesign の文字組みアキ量設定にあたる）。型を選ぶか、値を自分で決める。
        {
          kind: "select",
          path: "mojikumi.preset",
          label: "文字組みアキ量",
          options: [...MOJIKUMI_PRESETS.map((p): Opt => [p.id, p.label]), ["custom", "自分で決める"]],
          when: isJis,
        },
        {
          kind: "info",
          when: isJis,
          render: () => "括弧と句読点は半角の字形と、それに付くアキでできているとみなします。アキの量を字（全角1字＝1）で決めます。値を変えると「自分で決める」になります。",
        },
        { kind: "number", path: "mojikumi.afterClosing", label: "終わり括弧のあと", min: 0, max: 1, step: 0.125, unit: "字", when: isJis },
        { kind: "number", path: "mojikumi.afterComma", label: "読点のあと", min: 0, max: 1, step: 0.125, unit: "字", when: isJis },
        { kind: "number", path: "mojikumi.afterPeriod", label: "句点のあと", min: 0, max: 1, step: 0.125, unit: "字", when: isJis },
        { kind: "number", path: "mojikumi.beforeOpening", label: "始め括弧の前", min: 0, max: 1, step: 0.125, unit: "字", when: isJis },
        { kind: "number", path: "mojikumi.between", label: "終わり括弧・句読点のあとの始め括弧（」「 など）の間", min: 0, max: 1, step: 0.125, unit: "字", when: isJis },
        { kind: "number", path: "mojikumi.middleDot", label: "中点（・：；）の前後", min: 0, max: 1, step: 0.125, unit: "字", when: isJis },
        { kind: "number", path: "mojikumi.latin", label: "和欧間（和文と、横倒し・横組みの欧文の間）", min: 0, max: 0.5, step: 0.125, unit: "字", when: isJis },
        { kind: "check", path: "mojikumi.compress", label: "約物のアキを詰めて行の長さを合わせてよい", when: isJis },
      ],
    },
    {
      title: "自動整形",
      fields: [
        {
          kind: "select",
          path: "format.markup",
          label: "原稿の記法",
          options: [
            ["standard", "Kolophon の記法（｜漢字《かんじ》・＃見出し など）"],
            ["tex", "TeX の記法（\\ruby・\\section・$数式$ など）"],
          ],
        },
        {
          kind: "info",
          when: (s) => s.format.markup === "tex",
          render: () => "空行で段落を区切ります（続く行は1つの段落）。% から行末はコメント。知らない命令は中身だけを残します。",
        },
        { kind: "button", label: "おまかせ整形を適用", action: "recommended-format" },
        { kind: "check", path: "format.symbols", label: "符号を変換する（ーー→――、...→……）" },
        { kind: "check", path: "format.indent", label: "段落の頭を字下げする" },
        { kind: "check", path: "format.dialogueBlankLines", label: "会話文の前後の空行を削除する" },
        { kind: "check", path: "format.spaceAfterMarks", label: "文中の！？の後に全角空白を入れる" },
        { kind: "check", path: "format.limitMarks", label: "3つ以上続く！？を2つにする" },
        { kind: "check", path: "format.tcyDigits", label: "2〜3桁の半角数字を縦中横にする" },
        { kind: "check", path: "format.digitsFullWidth", label: "半角数字を全角にする" },
        { kind: "check", path: "format.kanjiNumerals", label: "数字を漢数字にする" },
        { kind: "select", path: "format.halfWidth", label: "半角英字", options: [["fullwidth", "全角にして立てる"], ["rotate", "半角のまま横倒しにする"]] },
        { kind: "check", path: "format.pageBreakMark", label: "＝＝＝ の行で改ページする" },
        { kind: "button", label: "整形で変わる行を見る", action: "show-diff" },
      ],
    },
    {
      title: "付記とノンブル",
      fields: [
        { kind: "info", when: isBook, render: () => "詳しい組み方では、「柱とマスターページ」で柱とノンブルを決めます。下のノンブルの書き方と位置の微調整は、どちらの組み方でも使えます。" },
        {
          kind: "select",
          path: "nombreStyle.front",
          label: "前付け（本扉・目次など）のノンブル",
          options: [
            ["continue", "本文と通し番号"],
            ["roman", "ローマ数字（i, ii, iii…）・本文は開始番号から"],
            ["roman-upper", "ローマ数字（I, II, III…）・本文は開始番号から"],
            ["none", "番号なし・本文は開始番号から"],
          ],
        },
        { kind: "select", path: "nombreStyle.numerals", label: "本文のノンブルの数字", options: [["arabic", "算用数字（1, 2, 3）"], ["fullwidth", "全角の算用数字（１, ２, ３）"], ["kanji", "漢数字（一, 二, 三）"]] },
        { kind: "number", path: "nombreStyle.outerMm", label: "ノンブルの位置：小口の側へ（負なら内側へ）", min: -30, max: 30, step: 0.5, unit: "mm" },
        { kind: "number", path: "nombreStyle.downMm", label: "ノンブルの位置：下へ（負なら上へ）", min: -30, max: 30, step: 0.5, unit: "mm" },
        { kind: "text", path: "note1", label: "付記1", placeholder: "作品名など", when: isSimple },
        { kind: "text", path: "note2", label: "付記2（付記1の対角に置く）", placeholder: "作者名など", when: isSimple },
        { kind: "check", path: "note2Faint", label: "付記2を薄くする", when: isSimple },
        { kind: "check", path: "nombre", label: "ページ番号（ノンブル）を付ける", when: isSimple },
        { kind: "number", path: "nombreStart", label: "開始番号", min: 1, max: 9999, step: 1 },
        {
          kind: "select",
          path: "placement",
          label: "配置",
          when: isSimple,
          options: [
            ["note-tl.nombre-bl", "付記1：左上　番号：左下"],
            ["note-tl.nombre-bc", "付記1：左上　番号：下中央"],
            ["note-bl.nombre-tl", "付記1：左下　番号：左上"],
            ["both-tl", "どちらも左上"],
            ["both-bl", "どちらも左下"],
          ],
        },
        { kind: "check", path: "spread", label: "見開き用に配置する（偶数ページは左右反転、付記なし）", when: isSimple },
        { kind: "check", path: "border", label: "枠線を付ける" },
        { kind: "check", path: "blankPageNombre", label: "白ページにもノンブルを付ける" },
      ],
    },
    {
      title: "柱とマスターページ",
      fields: [
        { kind: "info", when: isSimple, render: () => "「字組」で「詳しく」を選ぶと使えます。" },
        { kind: "text", path: "master.bookTitle", label: "書名（柱に使う。空なら書誌の書名）", placeholder: "本の題名", when: isBook },
        {
          kind: "select",
          path: "master.headPosition",
          label: "柱の位置",
          when: isBook,
          options: [
            ["top-outer", "上の余白・小口側"],
            ["top-center", "上の余白・中央"],
            ["fore-edge", "小口の余白に縦書き"],
          ],
        },
        {
          kind: "select",
          path: "master.nombrePosition",
          label: "ノンブルの位置",
          when: isBook,
          options: [
            ["bottom-outer", "下の余白・小口側"],
            ["bottom-center", "下の余白・中央"],
            ["top-outer", "上の余白・小口側"],
          ],
        },
        { kind: "number", path: "master.sizePt", label: "柱・ノンブルの文字サイズ", min: 5, max: 14, step: 0.5, unit: "pt", when: isBook },
        { kind: "masters" },
        { kind: "number", path: "master.gapMm", label: "版面からの距離", min: 1, max: 20, step: 0.5, unit: "mm", when: isBook },
        { kind: "info", when: isBook, render: () => "本文ページ" },
        { kind: "select", path: "master.bodyOdd", label: "奇数ページ（左）の柱", options: HEAD_SOURCES, when: isBook },
        { kind: "select", path: "master.bodyEven", label: "偶数ページ（右）の柱", options: HEAD_SOURCES, when: isBook },
        { kind: "check", path: "master.bodyNombre", label: "ノンブルを付ける", when: isBook },
        { kind: "info", when: isBook, render: () => "章の始まりのページ（大見出しのあるページ）" },
        { kind: "select", path: "master.openingOdd", label: "奇数ページ（左）の柱", options: HEAD_SOURCES, when: isBook },
        { kind: "select", path: "master.openingEven", label: "偶数ページ（右）の柱", options: HEAD_SOURCES, when: isBook },
        { kind: "check", path: "master.openingNombre", label: "ノンブルを付ける", when: isBook },
      ],
    },
    {
      title: "書誌とページ構成",
      fields: [
        { kind: "text", path: "bookInfo.title", label: "書名", placeholder: "本の題名" },
        { kind: "text", path: "bookInfo.author", label: "著者名" },
        { kind: "text", path: "bookInfo.publisher", label: "発行（奥付）", placeholder: "発行者・サークル名" },
        { kind: "text", path: "bookInfo.printer", label: "印刷（奥付）", placeholder: "印刷所" },
        { kind: "text", path: "bookInfo.issued", label: "発行日と版（奥付）", placeholder: "2026年10月1日　初版発行", multiline: true },
        { kind: "text", path: "bookInfo.extra", label: "そのほか奥付に載せること", multiline: true },
        { kind: "pages" },
        { kind: "text", path: "toc.title", label: "目次の題（空なら出さない）", placeholder: "目次" },
        { kind: "select", path: "toc.levels", label: "目次に載せる見出し", numeric: true, options: [["1", "大見出し（＃）だけ"], ["2", "中見出し（＃＃）まで"]] },
        { kind: "select", path: "toc.numerals", label: "目次のページ番号", options: [["arabic", "算用数字（2〜3桁は縦中横）"], ["kanji", "漢数字"]] },
        { kind: "select", path: "toc.leader", label: "目次のリーダー", options: TOC_LEADERS },
        { kind: "select", path: "notes.placement", label: "注（［＃注：…］）を置く場所", options: [["chapter", "章ごと（次の大見出しの前。番号も章ごと）"], ["end", "本の終わり（通し番号）"], ["page", "そのページの終わり（横組みは下、縦組みは左端。番号は章ごと）"]] },
        {
          kind: "select",
          path: "pages.padTo",
          label: "総ページ数をそろえる",
          numeric: true,
          options: [["1", "そろえない"], ["2", "2の倍数"], ["4", "4の倍数"], ["8", "8の倍数"], ["16", "16の倍数"]],
        },
        { kind: "info", render: () => "足りない分は、本文と後ろのページの間に白ページを入れます。扉・奥付などのページには柱とノンブルを付けません（ページ番号は数えます）。" },
      ],
    },
    {
      title: "色と飾り",
      fields: [
        { kind: "color", path: "paperColor", label: "紙の色", palette: PAPER_COLORS },
        { kind: "color", path: "textColor", label: "文字の色", palette: TEXT_COLORS },
        { kind: "info", tone: "warning", render: (s) => contrastWarning(s) },
        {
          kind: "info",
          when: (s) => s.paperColor.toLowerCase() !== "#ffffff" && s.pdfKind !== "screen",
          render: () => "入稿用 PDF では紙の色は刷りません（紙そのものの色として扱います）。",
        },
        { kind: "select", path: "decoration", label: "上下の飾り", options: DECORATIONS },
        { kind: "color", path: "decoColor1", label: "飾りの色1", palette: TEXT_COLORS },
        { kind: "color", path: "decoColor2", label: "飾りの色2", palette: TEXT_COLORS },
      ],
    },
    {
      title: "書体",
      fields: [{ kind: "font" }],
    },
    {
      title: "スタイル",
      fields: [{ kind: "styles" }],
    },
    {
      title: "画像",
      fields: [{ kind: "custom", id: "images" }],
    },
    {
      title: "表紙",
      fields: [
        { kind: "info", render: () => "題と著者名は「書誌とページ構成」のもの、書体は段落スタイル「書名」「著者名」のものです。背幅は本文のページ数と本文用紙から計算します。" },
        { kind: "color", path: "cover.background", label: "地の色", palette: COVER_COLORS },
        { kind: "color", path: "cover.textColor", label: "文字の色", palette: TEXT_COLORS },
        { kind: "select", path: "cover.frontImage", label: "表1（表）の画像", options: () => [["", "なし"], ...imageNames.map((n): Opt => [n, n])] },
        { kind: "select", path: "cover.backImage", label: "表4（裏）の画像", options: () => [["", "なし"], ...imageNames.map((n): Opt => [n, n])] },
        { kind: "check", path: "cover.spineText", label: "背に題と著者名を入れる（背幅4mm以上のとき）" },
        { kind: "custom", id: "cover" },
      ],
    },
    {
      title: "書き出し",
      fields: [
        {
          kind: "select",
          path: "pdfKind",
          label: "PDFの種類",
          options: [
            ["print", "入稿用（PDF/X・CMYK・トンボ付き）"],
            ["print-nomarks", "入稿用（PDF/X・CMYK・トンボなし）"],
            ["screen", "閲覧用（RGB）"],
          ],
        },
        {
          kind: "select",
          path: "output.pdfStandard",
          label: "入稿用 PDF の規格",
          options: [
            ["x1a", "PDF/X-1a:2003（迷ったらこちら）"],
            ["x4", "PDF/X-4（印刷条件の ICC プロファイルを埋め込む）"],
          ],
          when: (s) => s.pdfKind !== "screen",
        },
        {
          kind: "select",
          path: "output.iccPath",
          label: "印刷条件（ICC プロファイル）",
          options: (s) => {
            const list: Opt[] = [["", "（選んでいません）"], ...iccProfiles.map((p): Opt => [p.path, p.name])];
            const current = s.output.iccPath;
            if (current && !iccProfiles.some((p) => p.path === current)) list.push([current, current.split(/[\/]/).pop() ?? current]);
            return list;
          },
          when: (s) => s.pdfKind !== "screen" && s.output.pdfStandard === "x4",
        },
        { kind: "button", label: "ICC プロファイルのファイルを選ぶ…", action: "choose-icc", when: (s) => s.pdfKind !== "screen" && s.output.pdfStandard === "x4" },
        { kind: "check", path: "output.outline", label: "文字をアウトライン化する（フォントを埋め込まない）", when: (s) => s.pdfKind !== "screen" },
        { kind: "check", path: "output.overprintBlack", label: "スミ（K100%）の文字・罫をノセにする（オーバープリント）", when: (s) => s.pdfKind !== "screen" },
        {
          kind: "info",
          render: (s) =>
            s.pdfKind !== "screen" && s.output.overprintBlack
              ? "黒（#000000）の文字と罫を、下の色や画像を抜かずに重ねて刷ります。版ずれで文字の周りに白いすき間が出るのを防ぎます（InDesign の既定と同じ）。"
              : null,
        },
        { kind: "spots" },
        { kind: "check", path: "output.epubFonts", label: "EPUB に書体を埋め込む（使った字だけに絞る）" },
        {
          kind: "info",
          render: (s) =>
            s.pdfKind !== "screen" && s.output.outline
              ? "文字を図形にして書き出します。印刷所の指定があるときや、埋め込めないフォントを使うときに。PDF の中の文字は検索・コピーできなくなり、ファイルは大きくなります。"
              : null,
        },
        {
          kind: "info",
          tone: "warning",
          render: (s) =>
            s.pdfKind !== "screen" && s.output.pdfStandard === "x4" && !s.output.iccPath
              ? "PDF/X-4 には、印刷所が指定する印刷条件の ICC プロファイル（CMYK。例：Japan Color 2001 Coated）が要ります。"
              : null,
        },
        { kind: "select", path: "output.color", label: "色", options: [["auto", "自動（入稿用は CMYK、閲覧用・画像は RGB）"], ["gray", "グレースケール（モノクロ印刷用）"]] },
        {
          kind: "select",
          path: "output.imposition",
          label: "面付け",
          options: [
            ["single", "単ページ"],
            ["spread", "見開き（閲覧用 PDF と画像）"],
            ["saddle", "中綴じ（閲覧用 PDF。家庭のプリンターで冊子に）"],
          ],
        },
        {
          kind: "info",
          render: (s) =>
            s.output.imposition === "saddle" && s.pdfKind === "screen"
              ? "PDF の1枚に2ページずつ、刷る順に並べます（紙は仕上がりの幅の2倍。A5 の本なら A4 横）。両面印刷の「短辺とじ」で刷り、重ねて真ん中で折り、ホチキスで留めると本になります。ページ数が4の倍数でなければ、最後に白ページを足します。"
              : null,
        },
        {
          kind: "info",
          tone: "warning",
          render: (s) =>
            s.output.imposition === "spread" && s.pdfKind !== "screen"
              ? "入稿用 PDF は単ページで書き出します。見開きになるのは閲覧用 PDF と画像です。"
              : s.output.imposition === "saddle" && s.pdfKind !== "screen"
                ? "中綴じの面付けは閲覧用 PDF だけです（印刷所に頼むときは、印刷所が面付けします）。入稿用 PDF は単ページで書き出します。"
                : null,
        },
        { kind: "select", path: "image.format", label: "画像の形式", options: [["png", "PNG"], ["jpeg", "JPEG"]] },
        { kind: "select", path: "image.dpi", label: "画像の解像度", numeric: true, options: DPI_OPTIONS },
        { kind: "number", path: "image.jpegQuality", label: "JPEGの品質", min: 0.5, max: 1, step: 0.01, when: (s) => s.image.format === "jpeg" },
        { kind: "check", path: "output.zipImages", label: "画像を1つの ZIP にまとめる" },
        { kind: "text", path: "image.range", label: "書き出すページ（画像。空なら全ページ）", placeholder: "例：1-10, 15, 20-（前付けは i-iii）" },
        { kind: "check", path: "image.snsGroups", label: "SNS 向けに4枚ずつの組（フォルダ）に分ける" },
        { kind: "text", path: "image.credit", label: "画像にだけ入れるクレジット（下の余白に小さく）", placeholder: "例：© 山田花子／Kolophon" },
        { kind: "select", path: "output.paper", label: "本文用紙（背幅の計算）", options: [...Object.keys(PAPERS).map((k): Opt => [k, `${k}（1枚 ${PAPERS[k]}mm）`]), [CUSTOM_PAPER, CUSTOM_PAPER]] },
        { kind: "number", path: "output.paperThicknessMm", label: "紙1枚の厚さ", min: 0.03, max: 0.5, step: 0.005, unit: "mm", when: (s) => s.output.paper === CUSTOM_PAPER },
        {
          kind: "info",
          render: (s) =>
            pageCount > 0
              ? `背幅 約 ${spineWidthMm(pageCount, s.output).toFixed(1)}mm（${pageCount}ページ＝${Math.ceil(pageCount / 2)}枚 × ${paperThickness(s.output)}mm。表紙の厚さは含みません。紙の厚さは目安なので、入稿前に印刷所の計算で確かめてください）`
              : null,
        },
      ],
    },
    {
      title: "詳細設定",
      fields: [
        { kind: "info", render: () => "ふだんは既定のままで構いません。値を変えると、すぐに組み直します。" },
        { kind: "number", path: "advanced.rubyPercent", label: "ルビ・圏点の大きさ", min: 30, max: 80, step: 1, unit: "%" },
        { kind: "number", path: "advanced.tcyMaxDigits", label: "自動で縦中横にする桁数（上限）", min: 2, max: 4, step: 1, unit: "桁" },
        { kind: "text", path: "advanced.kinsokuStartExtra", label: "行頭に置かない字を足す", placeholder: "例：＊※" },
        { kind: "text", path: "advanced.kinsokuEndExtra", label: "行末に置かない字を足す", placeholder: "例：＄＃" },
        { kind: "number", path: "advanced.mathSpaceEm", label: "数式と和文の間", min: 0, max: 1, step: 0.05, unit: "字" },
        { kind: "number", path: "advanced.wrapGapChars", label: "画像の回り込みの間隔", min: 0, max: 5, step: 1, unit: "字" },
        { kind: "number", path: "advanced.noteScalePercent", label: "付記・ノンブルの大きさ（かんたん）", min: 50, max: 150, step: 5, unit: "%" },
        { kind: "number", path: "advanced.bleedMm", label: "塗り足し（入稿用 PDF）", min: 0, max: 10, step: 0.5, unit: "mm" },
        { kind: "number", path: "advanced.imagePpi", label: "PDF の画像の解像度（これを大きく超えたら縮める）", min: 150, max: 1200, step: 50, unit: "ppi" },
        { kind: "number", path: "advanced.safeMarginMm", label: "検査：仕上がり線から文字を離す距離", min: 0, max: 10, step: 0.5, unit: "mm" },
        { kind: "button", label: "詳細設定を既定に戻す", action: "reset-advanced" },
      ],
    },
    {
      title: "テンプレート",
      fields: [
        {
          kind: "info",
          render: () =>
            `今の設定（字組・スタイル・柱・ページ構成・詳細設定・書き出しなど、原稿と書名・著者名以外のすべて）を、自分のテンプレートとして保存できます。新規作成の既定：${defaultTemplateName || "標準の設定"}`,
        },
        { kind: "button", label: "今の設定をテンプレートとして保存…", action: "save-template" },
        { kind: "button", label: "テンプレートの一覧（適用・既定にする・削除）…", action: "open-templates" },
      ],
    },
  ];
}

/** 新規作成で使うテンプレートの名前（空なら標準の設定）。画面から知らされる。 */
let defaultTemplateName = "";
/** 文書の画像の名前（表紙の画像を選ぶのに使う）。画面から知らされる。 */
let imageNames: string[] = [];
/** 表紙の地の色の候補。 */
const COVER_COLORS: [string, string][] = [
  ["#ffffff", "白"],
  ["#f3ede0", "生成り"],
  ["#1f2a44", "紺"],
  ["#7a2e2e", "えんじ"],
  ["#2f4f3a", "深緑"],
  ["#222222", "黒"],
];

/** PDF/X-4 に使える ICC プロファイル（この PC で見つかったもの）。画面から知らされる。 */
let iccProfiles: { path: string; name: string }[] = [];

/** WCAG のコントラスト比が 4.5 未満なら警告を出す。 */
function contrastWarning(s: Settings): string | null {
  const ratio = contrastRatio(s.textColor, s.paperColor);
  return ratio < 4.5 ? `文字と紙の色のコントラストが低く、読みにくくなります（${ratio.toFixed(1)}：1。4.5：1 以上が目安）。` : null;
}

export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const [l1, l2] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

function getPath(obj: unknown, path: Path): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], obj);
}

function setPath(obj: unknown, path: Path, value: unknown): void {
  const keys = path.split(".");
  const last = keys.pop()!;
  const target = keys.reduce<Record<string, unknown>>((o, k) => o[k] as Record<string, unknown>, obj as Record<string, unknown>);
  target[last] = value;
}

export class SettingsPanel {
  private settings!: Settings;
  private fonts: FontOption[] = [];
  private defaultFontName = "";
  /** 合成フォントの欧文に使える書体（埋め込めるフォントすべて）。開いたときに読み込む。 */
  private allFonts: FontOption[] | undefined;
  /** 欧文の書体の一覧を読み込む（読み込んだら設定欄を描き直す）。 */
  loadAllFonts?: () => Promise<FontOption[]>;
  private readonly refreshers: (() => void)[] = [];
  /** 設定欄の外で中身を持つ部品（画像の一覧など）。 */
  readonly custom = new Map<string, () => HTMLElement>();

  constructor(
    private readonly root: HTMLElement,
    private readonly onChange: (s: Settings) => void,
    private readonly onAction: (action: string) => void,
  ) {}

  setDefaultTemplateName(name: string) {
    defaultTemplateName = name;
    this.refresh();
  }

  setImageNames(names: string[]) {
    // 組み直すたびに呼ばれるので、名前が変わったときだけ作り直す。
    if (names.length === imageNames.length && names.every((n, i) => n === imageNames[i])) return;
    imageNames = names;
    this.refresh();
  }

  setIccProfiles(list: { path: string; name: string }[]) {
    iccProfiles = list;
    this.refresh();
  }

  setPageCount(n: number) {
    if (n === pageCount) return;
    pageCount = n;
    this.refresh();
  }

  setFonts(fonts: FontOption[], defaultFontName: string) {
    this.fonts = fonts;
    this.defaultFontName = defaultFontName;
    if (this.settings) this.render(this.settings);
  }

  render(settings: Settings) {
    updateSpotList(settings.output.spotColors);
    this.settings = settings;
    const openState = new Map([...this.root.querySelectorAll("details")].map((d) => [d.dataset.title!, d.open]));
    this.root.replaceChildren();
    this.refreshers.length = 0;
    for (const section of sections()) {
      const details = document.createElement("details");
      details.dataset.title = section.title;
      details.open = openState.get(section.title) ?? !!section.open;
      const summary = document.createElement("summary");
      summary.textContent = section.title;
      const box = document.createElement("div");
      box.className = "fields";
      for (const field of section.fields) box.append(this.buildField(field));
      details.append(summary, box);
      this.root.append(details);
    }
    this.refresh();
  }

  /** 表示条件（when）と計算表示を、今の設定に合わせて更新する。 */
  private refresh() {
    for (const r of this.refreshers) r();
  }

  private changed(path: Path, value: unknown) {
    setPath(this.settings, path, value);
    // 文字組みアキ量：型を選んだらその値にし、値を自分で変えたら「自分で決める」にする（欄を書き直す）。
    if (path === "mojikumi.preset") {
      const preset = MOJIKUMI_PRESETS.find((p) => p.id === value);
      if (preset) Object.assign(this.settings.mojikumi, preset.value);
      this.render(this.settings);
    } else if (String(path).startsWith("mojikumi.") && this.settings.mojikumi.preset !== "custom") {
      this.settings.mojikumi.preset = "custom";
      this.render(this.settings);
    }
    if (path === "book.writingMode") {
      // 組み方向を変えたら、字数と行数を版面に収まるように決め直す（欄の数字も書き直す）。
      fitBookToWritingMode(this.settings.book);
      this.render(this.settings);
    }
    this.refresh();
    this.onChange(this.settings);
  }

  private buildField(field: Field): HTMLElement {
    const wrap = document.createElement("label");
    wrap.className = "field";
    const title = (text: string) => {
      const span = document.createElement("span");
      span.textContent = text;
      return span;
    };
    const when = "when" in field ? field.when : undefined;
    if (when) this.refreshers.push(() => (wrap.hidden = !when(this.settings)));

    switch (field.kind) {
      case "select": {
        const select = document.createElement("select");
        const fill = (options: Opt[]) => {
          select.replaceChildren(...options.map(([value, label]) => new Option(label, value)));
          select.value = String(getPath(this.settings, field.path));
        };
        if (typeof field.options === "function") {
          // 中身が変わる選択肢（見つかった ICC プロファイルなど）は、変わったときに作り直す。
          const make = field.options;
          let last = "";
          const update = () => {
            const options = make(this.settings);
            const key = JSON.stringify(options);
            if (key !== last) fill(options);
            last = key;
          };
          update();
          this.refreshers.push(update);
        } else {
          fill(field.options);
        }
        select.addEventListener("change", () => this.changed(field.path, field.numeric ? Number(select.value) : select.value));
        wrap.append(title(field.label), select);
        return wrap;
      }
      case "check": {
        wrap.className = "field check";
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = !!getPath(this.settings, field.path);
        input.addEventListener("change", () => this.changed(field.path, input.checked));
        wrap.append(input, document.createTextNode(field.label));
        return wrap;
      }
      case "number": {
        wrap.className = "field inline";
        const input = document.createElement("input");
        input.type = "number";
        Object.assign(input, { min: String(field.min), max: String(field.max), step: String(field.step) });
        input.value = String(getPath(this.settings, field.path));
        input.addEventListener("change", () => {
          // 空や数でない値は下限に（0 や負の数はそのまま）。
          const n = input.value.trim() === "" ? NaN : Number(input.value);
          const v = Math.min(field.max, Math.max(field.min, Number.isFinite(n) ? n : field.min));
          input.value = String(v);
          this.changed(field.path, v);
        });
        const row = document.createElement("span");
        row.className = "row";
        row.append(input, document.createTextNode(field.unit ?? ""));
        wrap.append(title(field.label), row);
        return wrap;
      }
      case "text": {
        const input: HTMLInputElement | HTMLTextAreaElement = field.multiline ? document.createElement("textarea") : document.createElement("input");
        if (input instanceof HTMLInputElement) input.type = "text";
        else input.rows = 2;
        input.placeholder = field.placeholder ?? "";
        input.value = String(getPath(this.settings, field.path) ?? "");
        input.addEventListener("input", () => this.changed(field.path, input.value));
        wrap.append(title(field.label), input);
        return wrap;
      }
      case "color":
        return this.buildColor(field.path, field.label, field.palette, title);
      case "styles":
        return this.buildStyles();
      case "masters":
        return new MasterEditor(this.settings.masters, () => this.onChange(this.settings)).element;
      case "spots": {
        const wrap = document.createElement("div");
        wrap.className = "field";
        const t = document.createElement("span");
        t.textContent = "特色（入稿用 PDF）";
        wrap.append(t, new SpotEditor(this.settings.output.spotColors, () => this.onChange(this.settings)).element);
        return wrap;
      }
      case "custom":
        return this.custom.get(field.id)?.() ?? document.createElement("div");
      case "pages":
        return new PageStructureEditor(this.settings.pages, () => this.onChange(this.settings)).element;
      case "font":
        return this.buildFont(title);
      case "info": {
        const div = document.createElement("div");
        div.className = field.tone === "warning" ? "warning" : "computed";
        this.refreshers.push(() => {
          const text = field.when && !field.when(this.settings) ? null : field.render(this.settings);
          div.hidden = !text;
          div.textContent = text ?? "";
        });
        return div;
      }
      case "button": {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = field.label;
        if (when) this.refreshers.push(() => (button.hidden = !when(this.settings)));
        button.addEventListener("click", () => {
          if (field.action === "kinsoku-strong" || field.action === "kinsoku-weak") {
            this.settings.kinsokuCustom = { ...KINSOKU_PRESETS[field.action === "kinsoku-strong" ? "strong" : "weak"] };
            this.render(this.settings);
            this.onChange(this.settings);
          } else if (field.action === "reset-advanced") {
            this.settings.advanced = structuredClone(DEFAULT_SETTINGS.advanced);
            this.render(this.settings);
            this.onChange(this.settings);
          } else if (field.action === "recommended-format") {
            Object.assign(this.settings.format, RECOMMENDED_FORMAT);
            this.render(this.settings);
            this.onChange(this.settings);
          } else {
            this.onAction(field.action);
          }
        });
        return button;
      }
    }
  }

  private buildColor(path: Path, label: string, palette: [string, string][], title: (t: string) => HTMLElement): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "field";
    const swatches = document.createElement("div");
    swatches.className = "swatches";
    const current = () => String(getPath(this.settings, path)).toLowerCase();
    const buttons = palette.map(([name, hex]) => {
      const b = document.createElement("button");
      b.type = "button";
      b.title = name;
      b.setAttribute("aria-label", name);
      b.style.background = hex;
      b.addEventListener("click", () => {
        picker.value = hex;
        this.changed(path, hex);
      });
      return b;
    });
    const picker = document.createElement("input");
    picker.type = "color";
    picker.title = "色を指定";
    picker.setAttribute("list", SPOT_LIST_ID);
    picker.value = current();
    picker.addEventListener("input", () => this.changed(path, picker.value));
    this.refreshers.push(() => {
      for (const [i, b] of buttons.entries()) b.setAttribute("aria-pressed", String(palette[i][1] === current()));
    });
    // 登録した特色も、ここから選べるようにする。
    // 濃さを変えた色（平網）も並べる。
    const spotButtons = spotInks(this.settings.output.spotColors).map((ink) => {
      const label = `特色：${ink.spot.name}${ink.tint < 1 ? ` ${Math.round(ink.tint * 100)}%` : ""}`;
      const b = document.createElement("button");
      b.type = "button";
      b.className = "spot-swatch";
      b.title = label;
      b.setAttribute("aria-label", label);
      b.style.background = ink.hex;
      b.addEventListener("click", () => {
        picker.value = ink.hex;
        this.changed(path, ink.hex);
      });
      return b;
    });
    swatches.append(...buttons, ...spotButtons, picker);
    wrap.append(title(label), swatches);
    return wrap;
  }

  private buildStyles(): HTMLElement {
    const box = document.createElement("div");
    box.className = "fields";
    box.style.padding = "0";
    const editor = new StyleEditor(
      box,
      () => this.settings.styles,
      () => this.fonts.map((f) => ({ name: f.name, choice: { name: f.name, postscriptName: f.postscriptName, path: f.path, index: f.index } })),
      () => this.onChange(this.settings),
    );
    editor.render();
    return box;
  }

  /** 書体を選ぶ欄（list の中から。空の選択肢は emptyLabel）。 */
  private fontSelect(label: string, path: Path, list: FontOption[], emptyLabel: string, title: (t: string) => HTMLElement): HTMLElement {
    const wrap = document.createElement("label");
    wrap.className = "field";
    const select = document.createElement("select");
    select.add(new Option(emptyLabel, ""));
    for (const f of list) select.add(new Option(f.name, `${f.path}#${f.index}`));
    const cur = getPath(this.settings, path) as FontChoice | null;
    select.value = cur ? `${cur.path}#${cur.index}` : "";
    if (cur && select.value === "") {
      // 一覧にないフォント（別の PC で作った文書・まだ読み込んでいない一覧）。選択肢に残す。
      select.add(new Option(list.length > 0 ? `${cur.name}（見つかりません）` : cur.name, `${cur.path}#${cur.index}`));
      select.value = `${cur.path}#${cur.index}`;
    }
    select.addEventListener("change", () => {
      const f = list.find((x) => `${x.path}#${x.index}` === select.value);
      if (!f && select.value !== "") return;
      this.changed(path, f ? { name: f.name, postscriptName: f.postscriptName, path: f.path, index: f.index } : null);
    });
    wrap.append(title(label), select);
    return wrap;
  }

  private buildFont(title: (t: string) => HTMLElement): HTMLElement {
    const box = document.createElement("div");
    box.className = "fields";
    box.style.padding = "0";
    const body = this.fontSelect("本文の書体", "font", this.fonts, `既定（${this.defaultFontName || "読み込み中"}）`, title);
    const hint = document.createElement("p");
    hint.className = "hint";
    hint.textContent = "PC に入っている、縦書き用の字形を持つ日本語フォントを表示しています。";
    body.append(hint);

    // 合成フォント：かなと欧文だけ別の書体にする。
    const heading = document.createElement("p");
    heading.className = "hint";
    heading.textContent = "合成フォント：本文の書体の字のうち、かな（ひらがな・カタカナ）と欧文（半角の英数字・記号）だけを別の書体にできます。スタイルで書体を指定した字には効きません。";
    const kana = this.fontSelect("かなの書体", "compositeFont.kana", this.fonts, "本文の書体のまま", title);
    const latin = this.fontSelect("欧文・数字の書体", "compositeFont.latin", this.allFonts ?? [], this.allFonts ? "本文の書体のまま" : "本文の書体のまま（一覧を読み込んでいます…）", title);
    if (!this.allFonts && this.loadAllFonts) {
      // 欧文の一覧は、PC のフォントをすべて調べるので、書体の欄を開いたときに初めて読み込む。
      const load = this.loadAllFonts;
      this.loadAllFonts = undefined;
      void load().then((list) => {
        this.allFonts = list;
        this.render(this.settings);
      });
    }
    box.append(body, heading, kana, latin);
    return box;
  }
}
