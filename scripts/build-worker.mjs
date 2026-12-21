import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { build } from "esbuild"

const root = process.cwd()
const outDir = path.join(root, "assets", "worker")
const outFile = path.join(outDir, "worker.cjs")

mkdirSync(outDir, { recursive: true })

const workerOnlyStubs = {
  name: "worker-only-stubs",
  setup(pluginBuild) {
    pluginBuild.onResolve({ filter: /^(next\/server|@vercel\/sandbox)$/ }, (args) => ({
      path: args.path,
      namespace: "worker-stub",
    }))
    pluginBuild.onLoad({ filter: /.*/, namespace: "worker-stub" }, () => ({
      contents: "export function after() {} export function connection() {} export class Sandbox {}",
      loader: "js",
    }))
  },
}

await build({
  entryPoints: [path.join(root, "src", "worker.ts")],
  outfile: outFile,
  bundle: true,
  minify: true,
  platform: "node",
  target: "node24",
  format: "cjs",
  plugins: [workerOnlyStubs],
  banner: {
    js: 'const __importMetaUrl = require("node:url").pathToFileURL(__filename).href;',
  },
  define: {
    "import.meta.url": "__importMetaUrl",
  },
  external: ["@prisma/client", "googleapis", "node:*"],
  logLevel: "info",
})

const hash = createHash("sha256")
hash.update(readFileSync(outFile))
hash.update(readFileSync(path.join(root, "prisma", "schema.prisma")))
const font = path.join(root, "assets", "fonts", "Montserrat-ExtraBold.ttf")
if (existsSync(font)) hash.update(readFileSync(font))

const digest = hash.digest("hex").slice(0, 16)
writeFileSync(path.join(outDir, "worker.sha256"), `${digest}\n`, "utf8")
console.log(`Built worker bundle (${digest}) -> ${path.relative(root, outFile)}`)
