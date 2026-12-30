import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"

import { bareImports, packageDirectory, readPackage } from "./bundled-packages.ts"

test("a bundled file belongs to its innermost package", () => {
  assert.equal(packageDirectory("/r/node_modules/.pnpm/react@19/node_modules/react/index.js"), "/r/node_modules/.pnpm/react@19/node_modules/react")
  assert.equal(packageDirectory("/r/node_modules/@pierre/diffs/dist/a.js"), "/r/node_modules/@pierre/diffs")
  assert.equal(packageDirectory("/r/apps/web/src/App.tsx"), null)
})

test("only packages count among a stylesheet's imports", () => {
  assert.deepEqual(bareImports(`@import "tailwindcss";\n@import './tokens.css' layer(ui);\n@import "@scope/pkg/a.css";\n@import "https://example.com/a.css";`), ["tailwindcss", "@scope/pkg/a.css"])
})

test("a package is listed with its license and notice files", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "zero-package-"))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  for (const [name, text] of [["package.json", '{"name":"a","version":"1.0.0","license":"MIT"}'], ["NOTICE.md", "notice"], ["LICENSE", "license"], ["index.js", ""]] as const) {
    writeFileSync(join(directory, name), text)
  }
  assert.deepEqual(readPackage(directory), {
    name: "a", version: "1.0.0", license: "MIT",
    files: [{ name: "LICENSE", text: "license" }, { name: "NOTICE.md", text: "notice" }],
  })
})
