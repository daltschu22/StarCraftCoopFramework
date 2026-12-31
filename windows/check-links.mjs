// Check repository links against the Git index so a Windows checkout
// catches incorrect path case and links to untracked build products.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { posix, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
const paths = new Set(files)
const headings = new Map()
const links = []
for (const file of files) {
  for (let dir = posix.dirname(file); dir !== '.'; dir = posix.dirname(dir)) paths.add(dir)
  if (!file.endsWith('.md')) continue
  const ids = new Set()
  headings.set(file, ids)
  let fence
  const lines = readFileSync(resolve(root, file), 'utf8').split(/\r?\n/)
  for (const [i, line] of lines.entries()) {
    if (fence) {
      if (line.trim().startsWith(fence)) fence = undefined
      continue
    }
    fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) continue
    const title = /^#{1,6}\s+(.+)/.exec(line)?.[1]
    if (title) {
      const slug = title.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M} _-]/gu, '').replaceAll(' ', '-')
      let id = slug
      for (let n = 1; ids.has(id); ++n) id = slug + '-' + n
      ids.add(id)
    }
    for (const [, href] of line.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (!/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) links.push({ file, line: i + 1, href })
    }
  }
}

for (const { file, line, href } of links) {
  const [path, id] = href.split('#')
  const target = path ? posix.join(posix.dirname(file), decodeURIComponent(path)).replace(/\/$/, '') : file
  if (!paths.has(target) || (id && headings.has(target) && !headings.get(target).has(decodeURIComponent(id)))) {
    console.error(`${file}:${line} has a broken link to ${href}`)
    process.exitCode = 1
  }
}
console.log(`Checked ${links.length} relative links in ${headings.size} Markdown files`)
