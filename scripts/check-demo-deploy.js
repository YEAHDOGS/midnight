// Guard for the demo-only deploy of midnight.dogs.red. Run before every `wrangler deploy` of wrangler.jsonc.
// It fails when the config could upload Worker code or attach a backend resource, when dist/ is not a
// finished static build, or when dist/ is not a sealed demo-only build of the app (built without
// VITE_DEMO_ONLY=true, or still carrying live matchmaking). Usage: node scripts/check-demo-deploy.js [path to wrangler config]
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEMO_HOSTNAME = 'midnight.dogs.red'
// Everything a static-only config may contain. Any other key (main, durable_objects, d1_databases, env, ...) fails.
const ALLOWED_CONFIG_KEYS = ['$schema', 'name', 'compatibility_date', 'routes', 'workers_dev', 'preview_urls', 'assets']
const ALLOWED_ASSET_KEYS = ['directory', 'not_found_handling', 'html_handling']
// Cloudflare refuses any single static asset larger than this
const MAX_ASSET_BYTES = 25 * 1024 * 1024
// Files a Pages-style build may contain that would add Worker code
const WORKER_CODE_NAMES = ['_worker.js', '_routes.json', 'functions']
// Paths the full app calls on its backend. The demo has no backend, so these answer 404 on midnight.dogs.red.
const BACKEND_PATH_PATTERN = /\/api\/[a-z-]+/g
// index.html carries this once Vite has built it with VITE_DEMO_ONLY=true (.env.production)
const DEMO_BUILD_STAMP = 'content="demo-only:true"'
// Live matchmaking's endpoint (src/live.js). src/shell/liveGateway.js leaves that module out of a demo-only build.
const LIVE_MATCH_PATH = '/api/live'
// The network seal's policy (src/gate/seal.js): a demo-only bundle always contains it
const SEAL_POLICY = "connect-src 'none'"

/** Removes // and block comments and trailing commas outside of strings, so JSON.parse accepts JSONC. */
function parseJsonc(text) {
  let json = ''
  let inString = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (inString) {
      json += char
      if (char === '\\') json += text[++i]
      else if (char === '"') inString = false
    } else if (char === '"') {
      inString = true
      json += char
    } else if (char === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
    } else if (char === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2) + 1
    } else {
      json += char
    }
  }
  return JSON.parse(json.replace(/,(\s*[}\]])/g, '$1'))
}

function listFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    return entry.isDirectory() ? listFiles(path) : [path]
  })
}

const configPath = resolve(REPO_ROOT, process.argv[2] ?? 'wrangler.jsonc')
const errors = []
const warnings = []

const config = parseJsonc(readFileSync(configPath, 'utf8'))

for (const key of Object.keys(config)) {
  if (!ALLOWED_CONFIG_KEYS.includes(key)) errors.push(`"${key}" is not allowed in a static-only config`)
}
for (const key of Object.keys(config.assets ?? {})) {
  if (!ALLOWED_ASSET_KEYS.includes(key)) errors.push(`"assets.${key}" is not allowed: it needs Worker code`)
}
if (!config.assets?.directory) errors.push('"assets.directory" is missing')
if (config.workers_dev !== false) errors.push('"workers_dev" must be false')
if (config.preview_urls !== false) errors.push('"preview_urls" must be false')

const routes = config.routes ?? []
const onlyDemoDomain = routes.length === 1 && routes[0].pattern === DEMO_HOSTNAME && routes[0].custom_domain === true
if (!onlyDemoDomain) errors.push(`"routes" must be exactly the ${DEMO_HOSTNAME} custom domain`)

const assetsDirectory = resolve(dirname(configPath), config.assets?.directory ?? 'dist')
if (!existsSync(join(assetsDirectory, 'index.html'))) {
  errors.push(`${assetsDirectory} has no index.html. Run "npm run build" first.`)
} else {
  for (const name of WORKER_CODE_NAMES) {
    if (existsSync(join(assetsDirectory, name))) errors.push(`${name} in the build would add Worker code`)
  }
  const files = listFiles(assetsDirectory)
  let totalBytes = 0
  const backendPaths = new Set()
  let sealed = false
  for (const file of files) {
    const { size } = statSync(file)
    totalBytes += size
    if (size > MAX_ASSET_BYTES) errors.push(`${file} is larger than Cloudflare's 25 MiB asset limit`)
    if (/\.(js|html)$/.test(file)) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.match(BACKEND_PATH_PATTERN) ?? []) backendPaths.add(match)
      if (text.includes(SEAL_POLICY)) sealed = true
    }
  }
  console.log(`Static build: ${files.length} files, ${(totalBytes / 1024).toFixed(0)} KiB, from ${assetsDirectory}`)
  if (!readFileSync(join(assetsDirectory, 'index.html'), 'utf8').includes(DEMO_BUILD_STAMP)) {
    errors.push('The build is not demo-only. Build it with VITE_DEMO_ONLY=true (the default in .env.production).')
  }
  if (!sealed) errors.push('The build has no network seal (src/gate/seal.js must be the first import of src/main.js)')
  if (backendPaths.has(LIVE_MATCH_PATH)) errors.push(`The build still contains live matchmaking (${LIVE_MATCH_PATH})`)
  backendPaths.delete(LIVE_MATCH_PATH)
  if (backendPaths.size > 0) {
    warnings.push(
      `The bundle still names ${[...backendPaths].join(', ')}: live code for sections that run simulated in the demo. ` +
        'The seal blocks every request, and the demo has no backend, so these would answer 404.'
    )
  }
}

for (const warning of warnings) console.warn(`WARNING: ${warning}`)
if (errors.length > 0) {
  for (const error of errors) console.error(`ERROR: ${error}`)
  console.error(`\n${configPath} is not safe to deploy as a static-only demo.`)
  process.exit(1)
}
console.log(`OK: ${configPath} is static-only (no Worker code, no bindings), custom domain ${DEMO_HOSTNAME}.`)
