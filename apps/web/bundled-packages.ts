import { readdirSync, readFileSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"

import type { Plugin } from "vite"

// bundledPackages lists the npm packages in the built app with their license
// files, from the module graph rather than node_modules: tools/notices turns
// the list into the notices the CLI embeds (decision 0219). Workers are
// bundled apart, before the app, so they share one instance's list.

export type BundledPackage = {
  name: string
  version: string
  license: string
  files: { name: string; text: string }[]
}

const require = createRequire(import.meta.url)

// packageDirectory is the npm package a file belongs to, null for our own.
export function packageDirectory(file: string): string | null {
  return /^.*\/node_modules\/(?:@[^/]+\/)?[^/]+(?=\/)/.exec(file.replaceAll("\\", "/"))?.[0] ?? null
}

// bareImports are the packages a stylesheet imports. Tailwind inlines them
// before Vite sees a module.
export function bareImports(css: string): string[] {
  return [...css.matchAll(/@import\s+["']((?![./])[^"':]+)["']/g)].flatMap((match) => match[1] ?? [])
}

// helperPackage names the build tool a virtual module's code comes from.
function helperPackage(id: string): string {
  const vite = dirname(require.resolve("vite/package.json"))
  if (id.startsWith("\0vite/")) return vite
  if (id.startsWith("\0rolldown/")) return dirname(createRequire(join(vite, "package.json")).resolve("rolldown/package.json"))
  throw new Error(`bundled module ${JSON.stringify(id)} has no known source; name it in bundled-packages.ts`)
}

export function readPackage(directory: string): BundledPackage {
  const metadata: unknown = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"))
  const field = (name: string): string => {
    const value: unknown = typeof metadata === "object" && metadata !== null ? Reflect.get(metadata, name) : undefined
    return typeof value === "string" ? value : ""
  }
  const files = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /licen[cs]e|copying|notice/i.test(entry.name))
    .map((entry) => ({ name: entry.name, text: readFileSync(join(directory, entry.name), "utf8") }))
    .sort((a, b) => (a.name < b.name ? -1 : 1))
  return { name: field("name"), version: field("version"), license: field("license"), files }
}

export function bundledPackages(output: string): { app: Plugin; worker: () => Plugin } {
  const directories = new Set<string>()
  const add = (file: string) => {
    const directory = packageDirectory(file)
    if (directory !== null) directories.add(directory)
  }
  const collect = (name: string): Plugin => ({
    name,
    apply: "build",
    generateBundle(_, bundle) {
      for (const item of Object.values(bundle)) {
        if (item.type === "asset") {
          for (const file of item.originalFileNames) add(join(this.environment.config.root, file))
          continue
        }
        for (const [id, module] of Object.entries(item.modules)) {
          const file = id.replace(/\?.*$/, "")
          const css = file.endsWith(".css")
          // A stylesheet leaves its chunk empty; a script that does was dropped.
          if (module.renderedLength === 0 && !css) continue
          if (id.startsWith("\0")) directories.add(helperPackage(id))
          else add(file)
          if (css && packageDirectory(file) === null) {
            for (const source of bareImports(readFileSync(file, "utf8"))) add(require.resolve(source))
          }
        }
      }
    },
  })
  return {
    app: {
      ...collect("zero-bundled-packages"),
      writeBundle() {
        const packages = [...directories].map(readPackage)
        packages.sort((a, b) => (`${a.name} ${a.version}` < `${b.name} ${b.version}` ? -1 : 1))
        writeFileSync(output, `${JSON.stringify(packages, null, 2)}\n`)
      },
    },
    worker: () => collect("zero-bundled-worker-packages"),
  }
}
