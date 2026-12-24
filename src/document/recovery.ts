import fs from "node:fs";
import path from "node:path";
import { parseDocument, serializeDocument, type KolophonDocument } from "./document.js";

// 作業中の文書の控え（NF-07）。異常終了しても、次の起動で戻せるようにする。
// 打つたびに控えるので、重い画像の中身は別のファイルに分け、画像が変わったときだけ書く
// （写真の多い本で、1字打つごとに何十 MB も書き直さないように）。
//   recovery.json：原稿・設定・画像の名前や大きさ（中身は空）と、画像のファイルの印（imageSet）
//   recovery-images-（印）.json：画像の中身（recovery.json の画像の順）
// 前の版の recovery.json（画像の中身も入ったもの。imageSet がない）も読める。

export interface RecoveredDocument {
  doc: KolophonDocument;
  filePath: string | null;
  savedAt: string;
}

const IMAGE_FILE = /^recovery-images-[\w-]+\.json(\.tmp)?$/;

export class RecoveryStore {
  private queue: Promise<unknown> = Promise.resolve();
  /** 消すたびに増やす。書いている途中で消されたら、書き終わっても置かない。 */
  private generation = 0;

  constructor(private readonly dir: string) {}

  private file(name = "recovery.json") {
    return path.join(this.dir, name);
  }

  private imageFile(set: string) {
    return this.file(`recovery-images-${set}.json`);
  }

  /** 途中で落ちても前の控えが壊れないよう、一時ファイルに書いてから置き換える。消されていたら置かない。 */
  private async replace(file: string, data: string, generation: number): Promise<boolean> {
    const tmp = `${file}.tmp`;
    await fs.promises.writeFile(tmp, data, "utf8");
    if (generation !== this.generation) {
      fs.rmSync(tmp, { force: true });
      return false;
    }
    fs.renameSync(tmp, file);
    return true;
  }

  /**
   * 控えを書く。doc の画像の中身は空でよく、中身は imageData で渡す（imageSet は中身の組の印）。
   * その印の中身をまだ書いていないのに imageData がなければ false（呼ぶ側が中身を付けて、もう一度渡す）。
   */
  save(doc: KolophonDocument, filePath: string | null, imageSet: string, imageData?: string[]): Promise<boolean> {
    const generation = this.generation;
    const run = async () => {
      if (generation !== this.generation) return true;
      await fs.promises.mkdir(this.dir, { recursive: true });
      const hasImages = doc.images.length > 0;
      if (hasImages && imageData) {
        if (!(await this.replace(this.imageFile(imageSet), JSON.stringify(imageData), generation))) return true;
      } else if (hasImages && !fs.existsSync(this.imageFile(imageSet))) return false;
      const data = { document: serializeDocument(doc), filePath, savedAt: new Date().toISOString(), imageSet: hasImages ? imageSet : "" };
      if (await this.replace(this.file(), JSON.stringify(data), generation)) this.removeImages(hasImages ? path.basename(this.imageFile(imageSet)) : undefined);
      return true;
    };
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  /** 控えを読む。なければ（壊れていれば）undefined。画像の中身が見つからなければ、その画像は入れない。 */
  load(): RecoveredDocument | undefined {
    try {
      const data = JSON.parse(fs.readFileSync(this.file(), "utf8")) as { document: string; filePath?: string | null; savedAt: string; imageSet?: string };
      const doc = parseDocument(data.document);
      if (data.imageSet) {
        let bytes: unknown[] = [];
        try {
          bytes = JSON.parse(fs.readFileSync(this.imageFile(data.imageSet), "utf8")) as unknown[];
        } catch {
          // 画像が読めなくても、原稿は戻す。
        }
        doc.images = doc.images.flatMap((img, i) => (typeof bytes[i] === "string" && bytes[i] ? [{ ...img, data: bytes[i] as string }] : []));
      }
      return { doc, filePath: data.filePath ?? null, savedAt: data.savedAt };
    } catch {
      return undefined;
    }
  }

  /** 控えを消す（保存した・破棄した）。書いている途中のものも置かない。 */
  clear(): void {
    this.generation++;
    fs.rmSync(this.file(), { force: true });
    this.removeImages();
  }

  private removeImages(keep?: string) {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return;
    }
    for (const n of names) if (IMAGE_FILE.test(n) && n !== keep) fs.rmSync(this.file(n), { force: true });
  }
}
