/**
 * dsh-session-manager — disk-side helpers (no DSH imports, independently testable).
 *
 * Session logs are append-only zstd frame sequences. We only need a small head
 * slice (physical header + title events) and a few tail frames (the last
 * `turn/end` reason) per session, then cache the result keyed by file
 * mtime+size so a panel reload does not re-read every log.
 */
import {
  existsSync, readFileSync, writeFileSync, renameSync, mkdirSync,
  readdirSync, statSync, rmSync, rmdirSync, unlinkSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import * as zlib from 'node:zlib'

/** File name used by the JSONL session persistence backend. */
const SESSION_LOG_RE = /^session(?:\.v(\d+))?\.jsonl(?:\.zstd)?$/

/** `$DSH_HOME`: explicit env wins; Windows HOME is usually empty, fall back to homedir()/.dsh. */
export function dshHome() {
  if (process.env.DSH_HOME) return process.env.DSH_HOME
  return join(homedir(), '.dsh')
}

export function sessionsRootOf(home) {
  return join(home, 'sessions')
}

/** Split a zstd frame sequence by real frame boundaries (not by magic guessing). */
export function zstdFrameSpans(buf) {
  const spans = []
  let pos = 0
  while (pos + 5 <= buf.length) {
    if (!(buf[pos] === 0x28 && buf[pos + 1] === 0xb5 && buf[pos + 2] === 0x2f && buf[pos + 3] === 0xfd)) break
    let p = pos + 4
    const fhd = buf[p]
    p += 1
    const fcsFlag = fhd >> 6
    const single = (fhd >> 5) & 1
    const checksum = (fhd >> 2) & 1
    const dictFlag = fhd & 3
    if (!single) p += 1
    p += [0, 1, 2, 4][dictFlag]
    p += fcsFlag === 0 ? (single ? 1 : 0) : fcsFlag === 1 ? 2 : fcsFlag === 2 ? 4 : 8
    let end = -1
    while (p + 3 <= buf.length) {
      const h = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16)
      p += 3
      const last = h & 1
      const type = (h >> 1) & 3
      const size = h >> 3
      if (type === 0) p += size
      else if (type === 1) p += 1
      else if (type === 2) p += size
      else break
      if (last) { end = p; break }
    }
    if (end < 0 || end > buf.length) break
    if (checksum) end += 4
    if (end > buf.length) break
    spans.push([pos, end])
    pos = end
  }
  return spans
}

function decodeFrame(buf, span) {
  try {
    return zlib.zstdDecompressSync(buf.subarray(span[0], span[1])).toString('utf8')
  } catch {
    return null
  }
}

function emptyMeta() {
  return {
    id: '', title: '', lastTurnKind: '', errorCode: '', errorMessage: '', hadTurnEnd: false,
    origin: '', parentSession: '',
  }
}

function parseLines(text, state) {
  for (const line of text.split('\n')) {
    if (!line) continue
    let obj
    try { obj = JSON.parse(line) } catch { continue }
    if (!obj || typeof obj !== 'object') continue
    if (obj.type === 'session' && typeof obj.id === 'string') {
      state.id = obj.id
      state.origin = typeof obj.origin === 'string' ? obj.origin : ''
      state.parentSession = typeof obj.parentSession === 'string' ? obj.parentSession : ''
      continue
    }
    if (obj.type === 'session/title' && obj.data && typeof obj.data.title === 'string') {
      state.title = obj.data.title
      continue
    }
    if (obj.type === 'turn/end' && obj.data && obj.data.reason && typeof obj.data.reason === 'object') {
      const reason = obj.data.reason
      state.lastTurnKind = typeof reason.kind === 'string' ? reason.kind : ''
      state.hadTurnEnd = true
      state.errorCode = ''
      state.errorMessage = ''
      const err = reason.error
      if (err && typeof err === 'object') {
        state.errorCode = typeof err.code === 'string' ? err.code : ''
        state.errorMessage = typeof err.message === 'string' ? err.message.slice(0, 300) : ''
      }
    }
  }
}

/**
 * Extract header id, latest title and last turn/end reason from one log file.
 *
 * A session log can hold thousands of small zstd frames, so only the first
 * frame (header), the first few frames until a title appears, and a bounded
 * run of frames from the tail (newest turn/end + newer title) are decoded.
 * The first title almost always lands within a handful of frames, and the
 * last turn/end is within a few frames of the end.
 */
export function computeMeta(file, titleHint = '') {
  const state = emptyMeta()
  if (titleHint) state.title = titleHint
  let buf
  try {
    buf = readFileSync(file)
  } catch (error) {
    return { ...state, readError: String((error && error.message) || error) }
  }
  if (buf.length >= 4 && buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd) {
    const spans = zstdFrameSpans(buf)
    if (spans.length === 0) return state

    // 1) physical header, then scan forward until a title is known. A title
    //    hint from the projection cache lets us skip the expensive forward scan.
    const firstText = decodeFrame(buf, spans[0])
    if (firstText !== null) parseLines(firstText, state)
    let scanned = 1
    const HEAD_CAP = 48
    while (state.title === '' && scanned < Math.min(HEAD_CAP, spans.length)) {
      const text = decodeFrame(buf, spans[scanned])
      scanned += 1
      if (text !== null) parseLines(text, state)
    }

    // 2) walk backward from the end for the newest turn/end and any title,
    //    stopping as soon as both are found (or the bounded window is spent).
    const TAIL_CAP = 24
    const tailFrames = []
    let foundTurn = false
    let foundTitle = false
    for (let i = spans.length - 1; i >= scanned && tailFrames.length < TAIL_CAP; i -= 1) {
      const text = decodeFrame(buf, spans[i])
      if (text === null) continue
      tailFrames.push([i, text])
      const probe = emptyMeta()
      parseLines(text, probe)
      if (probe.hadTurnEnd) foundTurn = true
      if (probe.title !== '') foundTitle = true
      // Once the newest turn/end is found, a few more frames are enough to
      // catch a title event written right after it; titles rarely change later.
      if (foundTurn && (foundTitle || tailFrames.length >= 8)) break
    }
    // Apply in chronological order so the newest title wins; frames already
    // parsed in the forward pass are not revisited.
    for (let i = tailFrames.length - 1; i >= 0; i -= 1) {
      parseLines(tailFrames[i][1], state)
    }
  } else {
    // compression: 'none' logs are raw UTF-8 JSONL.
    parseLines(buf.toString('utf8'), state)
  }
  return state
}

// ---- metadata cache (memory + $DSH_HOME/.session-manager/meta.json) ----

const MEMORY_META = new Map()
let diskCache = null
let saveTimer = null

function metaCacheFile() {
  return join(dshHome(), '.session-manager', 'meta.json')
}

function loadDiskCache() {
  if (diskCache !== null) return diskCache
  diskCache = new Map()
  try {
    const raw = JSON.parse(readFileSync(metaCacheFile(), 'utf8'))
    if (raw && typeof raw === 'object' && raw.version === 2 && raw.entries && typeof raw.entries === 'object') {
      for (const [file, entry] of Object.entries(raw.entries)) {
        if (entry && typeof entry === 'object' && typeof entry.key === 'string' && entry.meta && typeof entry.meta === 'object') {
          diskCache.set(file, entry)
        }
      }
    }
  } catch { /* no cache yet */ }
  return diskCache
}

function scheduleDiskSave() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    flushMetaCache()
  }, 800)
  try { saveTimer.unref() } catch { /* ignore */ }
}

export function flushMetaCache() {
  if (diskCache === null) return
  const entries = {}
  for (const [file, entry] of diskCache) entries[file] = entry
  const file = metaCacheFile()
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = file + '.tmp-' + process.pid + '-' + Date.now()
    writeFileSync(tmp, JSON.stringify({ version: 2, entries }), 'utf8')
    renameSync(tmp, file)
  } catch { /* cache write failures never affect the main flow */ }
}

export function sessionMeta(file, mtimeMs, size, titleHint = '') {
  const key = Math.round(mtimeMs) + '|' + size + '|' + titleHint
  const mem = MEMORY_META.get(file)
  if (mem && mem.key === key) return mem.meta
  const disk = loadDiskCache()
  const hit = disk.get(file)
  if (hit && hit.key === key) {
    MEMORY_META.set(file, hit)
    return hit.meta
  }
  const meta = computeMeta(file, titleHint)
  const entry = { key, meta }
  MEMORY_META.set(file, entry)
  disk.set(file, entry)
  scheduleDiskSave()
  return meta
}

/** Last cached metadata for a file regardless of its mtime (used for live logs). */
function peekMeta(file) {
  const mem = MEMORY_META.get(file)
  if (mem) return mem.meta
  const hit = loadDiskCache().get(file)
  return hit ? hit.meta : null
}

/** Latest title the Host projection cache already computed for a session, if any. */
function projectionTitleFor(home, id) {
  try {
    const file = join(home, 'storages', 'session_projcache', 'sessions', id + '.json')
    const raw = JSON.parse(readFileSync(file, 'utf8'))
    const title = raw && raw.record && raw.record.rows && raw.record.rows.title
    if (title && typeof title === 'object' && typeof title.val === 'string') return title.val
    if (typeof title === 'string') return title
  } catch { /* no projection cache */ }
  return ''
}

export function forgetSessionMeta(file) {
  if (!file) return
  MEMORY_META.delete(file)
  const disk = loadDiskCache()
  if (disk.delete(file)) scheduleDiskSave()
}

// ---- session directory scanning ----

function logVersion(name) {
  const match = SESSION_LOG_RE.exec(name)
  if (!match) return -1
  return match[1] === undefined ? 0 : Number(match[1])
}

function chooseLogName(names) {
  let best = null
  let bestVersion = -1
  let bestZstd = -1
  for (const name of names) {
    const version = logVersion(name)
    if (version < 0) continue
    const zstd = name.endsWith('.zstd') ? 1 : 0
    if (version > bestVersion || (version === bestVersion && zstd > bestZstd)) {
      best = name
      bestVersion = version
      bestZstd = zstd
    }
  }
  return best
}

/**
 * Scan `$DSH_HOME/sessions/<project>/<session-dir>/session*.jsonl[.zstd]`.
 * The authoritative id comes from the log header; the directory name is the
 * fallback when the header is unreadable.
 */
export function scanSessions(home, options = {}) {
  const root = sessionsRootOf(home)
  const rows = []
  if (!existsSync(root)) return rows
  const liveIds = options && options.liveIds
  const isLive = (id) => !!liveIds && typeof liveIds.has === 'function' && liveIds.has(id)
  let projects
  try { projects = readdirSync(root, { withFileTypes: true }) } catch { return rows }
  for (const project of projects) {
    if (!project.isDirectory()) continue
    const projectDir = join(root, project.name)
    let children
    try { children = readdirSync(projectDir, { withFileTypes: true }) } catch { continue }
    for (const child of children) {
      if (!child.isDirectory()) continue
      const dir = join(projectDir, child.name)
      let entries
      try { entries = readdirSync(dir, { withFileTypes: true }) } catch { continue }
      const logs = entries.filter(e => e.isFile() && SESSION_LOG_RE.test(e.name)).map(e => e.name)
      const fileName = chooseLogName(logs)
      if (fileName === null) continue
      const file = join(dir, fileName)
      let st
      try { st = statSync(file) } catch { continue }
      const titleHint = projectionTitleFor(home, child.name)
      let meta
      if (isLive(child.name)) {
        // A live session appends continuously; re-reading its whole log on every
        // list poll is the main scroll-lag source. Use its cached metadata and
        // the Host projection cache title instead of decoding the log again.
        const cached = peekMeta(file)
        meta = {
          id: child.name,
          title: titleHint || (cached && cached.title) || '',
          lastTurnKind: cached ? cached.lastTurnKind || '' : '',
          errorCode: cached ? cached.errorCode || '' : '',
          errorMessage: cached ? cached.errorMessage || '' : '',
          origin: cached ? cached.origin || '' : '',
          parentSession: cached ? cached.parentSession || '' : '',
        }
      } else {
        meta = sessionMeta(file, st.mtimeMs, st.size, titleHint)
      }
      rows.push({
        id: meta.id || child.name,
        dirName: child.name,
        projName: project.name,
        dir,
        file,
        mtime: st.mtimeMs,
        size: st.size,
        title: meta.title || '',
        lastTurnKind: meta.lastTurnKind || '',
        errorCode: meta.errorCode || '',
        errorMessage: meta.errorMessage || '',
        origin: meta.origin || '',
        parentSession: meta.parentSession || '',
      })
    }
  }
  return rows
}

/** Remove one session-owned directory after verifying it holds only canonical session logs. */
export function removeSessionDir(dir) {
  const entries = readdirSync(dir, { withFileTypes: true })
  for (const entry of entries) {
    if (!entry.isFile() || !SESSION_LOG_RE.test(entry.name)) {
      throw new Error('unexpected entry in session directory: ' + entry.name)
    }
  }
  rmSync(dir, { recursive: true, force: true })
}

/** Remove the now-empty project directory when its parent is the sessions root. */
export function cleanupEmptyProjectDir(home, sessionDir) {
  const root = sessionsRootOf(home)
  const projectDir = dirname(sessionDir)
  if (dirname(projectDir) !== root) return
  try {
    if (existsSync(projectDir) && readdirSync(projectDir).length === 0) rmdirSync(projectDir)
  } catch { /* ignore */ }
}

/** Delete the derived projection-cache rows for one session (safe: they are derived). */
export function removeProjectionCacheForSession(home, id) {
  const dir = join(home, 'storages', 'session_projcache', 'sessions')
  const names = new Set([id + '.json'])
  if (id.startsWith('session-')) {
    names.add(id.slice('session-'.length) + '.json')
  } else {
    names.add('session-' + id + '.json')
  }
  for (const name of names) {
    try { unlinkSync(join(dir, name)) } catch (error) {
      if (error && error.code !== 'ENOENT') throw error
    }
  }
}
