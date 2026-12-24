import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { newDocument, serializeDocument, type DocImage } from "../document/document.js";
import { RecoveryStore } from "../document/recovery.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "kolophon-recovery-"));
const image = (name: string, data = ""): DocImage => ({ name, mime: "image/png", data, width: 1, height: 1 });
const doc = (text: string, names: string[] = []) => ({ ...newDocument(text), images: names.map((n) => image(n)) });

describe("作業中の文書の控え", () => {
  it("画像の中身は別のファイルに分け、同じ画像なら書き直さずに原稿だけ控える。読むと元の文書に戻る", async () => {
    const dir = tmp();
    const store = new RecoveryStore(dir);
    assert.equal(await store.save(doc("一", ["絵", "写真"]), "a.kolo", "s1", ["QQ==", "Qg=="]), true);
    const file = path.join(dir, "recovery-images-s1.json");
    const before = fs.statSync(file).mtimeMs;
    assert.equal(await store.save(doc("二", ["絵", "写真"]), "a.kolo", "s1"), true);
    assert.equal(fs.statSync(file).mtimeMs, before);
    assert.ok(!fs.readFileSync(path.join(dir, "recovery.json"), "utf8").includes("QQ=="));
    const r = new RecoveryStore(dir).load()!;
    assert.equal(r.doc.text, "二");
    assert.equal(r.filePath, "a.kolo");
    assert.deepEqual(r.doc.images.map((i) => [i.name, i.data]), [["絵", "QQ=="], ["写真", "Qg=="]]);
  });

  it("まだ書いていない画像の組なら false を返し、控えは変えない。画像の組が変われば、前の組のファイルは消す", async () => {
    const dir = tmp();
    const store = new RecoveryStore(dir);
    await store.save(doc("一", ["絵"]), null, "s1", ["QQ=="]);
    assert.equal(await store.save(doc("二", ["絵"]), null, "s2"), false);
    assert.equal(store.load()!.doc.text, "一");
    await store.save(doc("二", ["絵"]), null, "s2", ["Qg=="]);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["recovery-images-s2.json", "recovery.json"]);
    // 画像のない文書なら、画像のファイルは残さない。
    await store.save(doc("三"), null, "s3");
    assert.deepEqual(fs.readdirSync(dir), ["recovery.json"]);
  });

  it("書いている途中で消したら、書き終わっても控えは残らない", async () => {
    const dir = tmp();
    const store = new RecoveryStore(dir);
    const a = store.save(doc("一", ["絵"]), null, "s1", ["QQ=="]);
    const b = store.save(doc("二", ["絵"]), null, "s1");
    store.clear();
    await Promise.all([a, b]);
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.equal(store.load(), undefined);
  });

  it("前の版の控え（画像の中身も入ったもの）を読む。画像のファイルが読めなくても、原稿は戻す", async () => {
    const dir = tmp();
    const store = new RecoveryStore(dir);
    const old = { ...newDocument("前の版"), images: [image("絵", "QQ==")] };
    fs.writeFileSync(path.join(dir, "recovery.json"), JSON.stringify({ document: serializeDocument(old), filePath: null, savedAt: "2026-01-01T00:00:00Z" }));
    assert.equal(store.load()!.doc.images[0].data, "QQ==");
    await store.save(doc("新しい版", ["絵"]), null, "s1", ["QQ=="]);
    fs.writeFileSync(path.join(dir, "recovery-images-s1.json"), "壊れた");
    assert.equal(store.load()!.doc.text, "新しい版");
    assert.deepEqual(store.load()!.doc.images, []);
  });
});
