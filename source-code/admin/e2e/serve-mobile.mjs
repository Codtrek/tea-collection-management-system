// Serves the owner app's static web export (`expo export --platform web`) for e2e/owner-journey.
// Like a host's rewrites: /estate/12 is answered by estate/[estateId].html, /factories by
// factories.html. `expo serve` doesn't map dynamic routes, so a reload on /estate/12 was a 404.
//   node e2e/serve-mobile.mjs <dist dir> <port>
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

const [, , distArg = '../mobile/dist', portArg = '8099'] = process.argv
const dist = path.resolve(distArg)
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
}

const isFile = (p) => existsSync(p) && statSync(p).isFile()
const isDir = (p) => existsSync(p) && statSync(p).isDirectory()
const dynamic = (dir, html) =>
  readdirSync(dir).find((name) => /^\[[^\]]+\]/.test(name) && (html ? name.endsWith('.html') : isDir(path.join(dir, name))))

/** The exported file for a URL path, following [param] files and folders. */
function resolve(urlPath) {
  const direct = path.join(dist, urlPath)
  if (!direct.startsWith(dist)) return null
  if (isFile(direct)) return direct
  if (isFile(`${direct}.html`)) return `${direct}.html`
  if (isFile(path.join(direct, 'index.html'))) return path.join(direct, 'index.html')
  const parts = urlPath.split('/').filter(Boolean)
  let dir = dist
  for (const [i, part] of parts.entries()) {
    const last = i === parts.length - 1
    if (last) {
      if (isFile(path.join(dir, `${part}.html`))) return path.join(dir, `${part}.html`)
      if (isFile(path.join(dir, part, 'index.html'))) return path.join(dir, part, 'index.html')
      const file = dynamic(dir, true)
      return file ? path.join(dir, file) : null
    }
    if (isDir(path.join(dir, part))) dir = path.join(dir, part)
    else {
      const folder = dynamic(dir, false)
      if (!folder) return null
      dir = path.join(dir, folder)
    }
  }
  return path.join(dist, 'index.html')
}

createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
  const file = resolve(urlPath)
  if (!file) {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not Found')
    return
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' })
  createReadStream(file).pipe(res)
}).listen(Number(portArg), () => console.log(`owner app on http://localhost:${portArg} (from ${dist})`))
