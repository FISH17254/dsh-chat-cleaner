/**
 * dsh-session-manager — Host half.
 *
 * Provides one loopback HTTP endpoint `POST /x-session-manager/api` used by the
 * browser half:
 *   - list            workspaces + disk sessions with archive/pin/failure state
 *   - deleteSessions  permanently delete session directories (skip live ones)
 *   - deleteArchived  one-click: delete every archived session
 *   - deleteInvalid   one-click: delete sessions whose last turn ended in error
 *   - deleteWorkspace delete a workspace registration; withSessions also deletes
 *                     all of its sessions (the project directory itself is untouched)
 *
 * Mutations go through the Host workspace registry so its in-memory state and
 * the sidebar follow stream stay consistent; after each removed session the
 * Host `api-session/removed` event is emitted so connected Clients drop the row
 * immediately. No direct workspace.json editing here.
 */
import {
  dshHome, scanSessions, removeSessionDir, cleanupEmptyProjectDir,
  removeProjectionCacheForSession, flushMetaCache, forgetSessionMeta,
} from './core.js'

export const name = 'dsh-session-manager'
export const inject = ['webServer', 'workspaceRegistry']

const ROUTE_PATH = '/x-session-manager/api'
const MAX_BODY_BYTES = 1 << 20

function msg(error) {
  return String((error && error.message) || error)
}

// Mirrors dsh-session-title's cleanTitleText + UTF-8 truncation so a cold
// rename produces the same normalized `session/title` payload as a live rename.
const TITLE_OSC_SEQUENCE = /(?:\u001B\]|\u009D)(?:(?!\u0007|\u001B\\)[\s\S])*(?:\u0007|\u001B\\|$)/gu
const TITLE_CSI_SEQUENCE = /(?:\u001B\[|\u009B)[0-?]*[ -/]*[@-~]/gu
const TITLE_ESC_SEQUENCE = /\u001B[@-_]/gu
const TITLE_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu
const TITLE_DIRECTIONAL = /[\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu

function normalizeTitle(raw, maxBytes) {
  const cleaned = String(raw == null ? '' : raw)
    .replace(TITLE_OSC_SEQUENCE, '')
    .replace(TITLE_CSI_SEQUENCE, '')
    .replace(TITLE_ESC_SEQUENCE, '')
    .replace(TITLE_CONTROL, '')
    .replace(TITLE_DIRECTIONAL, '')
    .replace(/\s+/gu, ' ')
    .trim()
  const bytes = Buffer.byteLength(cleaned, 'utf8')
  if (bytes <= maxBytes) return cleaned
  let used = 0
  let output = ''
  for (const character of cleaned) {
    const size = Buffer.byteLength(character, 'utf8')
    if (used + size > maxBytes) break
    output += character
    used += size
  }
  return output.trimEnd()
}

function liveSessionsOf(ctx) {
  try {
    const svc = ctx.get('sessions')
    if (svc && typeof svc.list === 'function') return svc.list() || []
  } catch { /* ignore */ }
  return []
}

function liveIdSet(ctx) {
  const out = new Set()
  for (const session of liveSessionsOf(ctx)) {
    if (session && typeof session.id === 'string') out.add(session.id)
  }
  return out
}

function runningIdSet(ctx) {
  const out = new Set()
  try {
    const agents = ctx.get('agents')
    if (!agents || typeof agents.get !== 'function') return out
    for (const session of liveSessionsOf(ctx)) {
      if (!session || typeof session.id !== 'string') continue
      try {
        if (agents.get(session.id)?.status === 'running') out.add(session.id)
      } catch { /* ignore one agent lookup */ }
    }
  } catch { /* ignore */ }
  return out
}

/**
 * One controller over the Host workspace registry and the sessions directory.
 * Exported for offline tests; `apply` wires it to the HTTP route.
 */
export function createController(ctx) {
  const liveTitleOverrides = new Map()

  function snapshot() {
    const home = dshHome()
    const registry = ctx.workspaceRegistry
    const workspaces = []
    const owner = new Map()
    for (const workspace of registry.list()) {
      let sessionIds = []
      try { sessionIds = [...workspace.sessionIds].map(String) } catch { sessionIds = [] }
      const item = {
        id: String(workspace.id),
        path: workspace.path,
        title: workspace.title,
        sessionIds,
      }
      workspaces.push(item)
      for (const sessionId of sessionIds) {
        if (!owner.has(sessionId)) owner.set(sessionId, item.id)
      }
    }

    const archived = new Set(registry.archivedSessionIds.map(String))
    const pinned = new Set(registry.pinnedSessionIds.map(String))
    const live = liveIdSet(ctx)
    const running = runningIdSet(ctx)

    const rows = scanSessions(home, { liveIds: live })
    const seen = new Set()
    const sessions = []
    for (const row of rows) {
      seen.add(row.id)
      sessions.push({
        id: row.id,
        title: (live.has(row.id) && liveTitleOverrides.get(row.id)) || row.title,
        dir: row.dir,
        file: row.file,
        projName: row.projName,
        workspaceId: owner.get(row.id) || null,
        archived: archived.has(row.id),
        pinned: pinned.has(row.id),
        live: live.has(row.id),
        running: running.has(row.id),
        mtime: row.mtime,
        size: row.size,
        lastTurnKind: row.lastTurnKind || '',
        errorCode: row.errorCode || '',
        errorMessage: row.errorMessage || '',
        origin: row.origin || '',
        parentSession: row.parentSession || '',
        isSubagent: row.origin === 'subagent',
        invalid: row.lastTurnKind === 'error',
      })
    }

    // Live sessions that have not materialized a file yet still need a row.
    for (const session of liveSessionsOf(ctx)) {
      if (!session || typeof session.id !== 'string' || seen.has(session.id)) continue
      const createdAt = session.header && typeof session.header.createdAt === 'number' ? session.header.createdAt : 0
      sessions.push({
        id: session.id,
        title: liveTitleOverrides.get(session.id) || '',
        dir: null,
        file: null,
        projName: '',
        workspaceId: owner.get(session.id) || null,
        archived: archived.has(session.id),
        pinned: pinned.has(session.id),
        live: true,
        running: running.has(session.id),
        mtime: createdAt,
        size: 0,
        lastTurnKind: '',
        errorCode: '',
        errorMessage: '',
        origin: session.header && typeof session.header.origin === 'string' ? session.header.origin : '',
        parentSession: session.header && typeof session.header.parentSession === 'string' ? session.header.parentSession : '',
        isSubagent: !!(session.header && session.header.origin === 'subagent'),
        invalid: false,
      })
    }
    sessions.sort((left, right) => right.mtime - left.mtime)

    return {
      ok: true,
      apiVersion: 2,
      home,
      workspaces,
      archivedSessionIds: [...archived],
      pinnedSessionIds: [...pinned],
      sessions,
      counts: {
        workspaces: workspaces.length,
        sessions: sessions.length,
        archived: sessions.filter(session => session.archived).length,
        archivedTotal: archived.size,
        invalid: sessions.filter(session => session.invalid).length,
        live: sessions.filter(session => session.live).length,
      },
    }
  }

  async function cleanupRegistryForSession(id, warnings) {
    const registry = ctx.workspaceRegistry
    for (const workspace of registry.list()) {
      let owned = false
      try { owned = [...workspace.sessionIds].map(String).includes(id) } catch { owned = false }
      if (!owned) continue
      try {
        await workspace.detachSession(id)
      } catch (error) {
        warnings.push('detach ' + String(workspace.id) + ': ' + msg(error))
      }
    }
    try { await registry.unarchiveSession(id) } catch (error) {
      warnings.push('unarchive: ' + msg(error))
    }
    try { await registry.unpinSession(id) } catch (error) {
      warnings.push('unpin: ' + msg(error))
    }
  }

  async function deleteIds(rawIds) {
    const home = dshHome()
    const live = liveIdSet(ctx)
    const running = runningIdSet(ctx)
    const rows = scanSessions(home, { liveIds: live })
    const byId = new Map()
    for (const row of rows) {
      if (!byId.has(row.id)) byId.set(row.id, [])
      byId.get(row.id).push(row)
    }

    const uniqueIds = [...new Set(rawIds.map(String))]
    const removed = []
    const cleaned = []
    const skipped = []
    const errors = []

    for (const id of uniqueIds) {
      if (live.has(id)) {
        skipped.push({ id, reason: 'live' })
        continue
      }
      if (running.has(id)) {
        skipped.push({ id, reason: 'running' })
        continue
      }
      const files = byId.get(id) || []
      let removedDirs = 0
      const localErrors = []
      for (const row of files) {
        try {
          removeSessionDir(row.dir)
          removedDirs += 1
          cleanupEmptyProjectDir(home, row.dir)
          forgetSessionMeta(row.file)
        } catch (error) {
          localErrors.push(row.dir + ': ' + msg(error))
        }
      }
      if (files.length > 0 && removedDirs === 0) {
        errors.push({ id, error: localErrors.join('; ') })
        continue
      }

      const warnings = []
      try {
        removeProjectionCacheForSession(home, id)
      } catch (error) {
        warnings.push('projection cache: ' + msg(error))
      }
      await cleanupRegistryForSession(id, warnings)
      try {
        ctx.emit('api-session/removed', id)
      } catch (error) {
        warnings.push('emit removed: ' + msg(error))
      }
      if (removedDirs > 0) removed.push({ id, dirs: removedDirs, warnings })
      else cleaned.push({ id, warnings })
      liveTitleOverrides.delete(id)
      if (localErrors.length > 0) errors.push({ id, error: localErrors.join('; ') })
    }

    return { removed, cleaned, skipped, errors }
  }

  async function deleteSessions(ids) {
    const result = await deleteIds(ids)
    return { ok: true, ...result }
  }

  async function deleteArchived(requestedIds) {
    const listed = Array.isArray(requestedIds) ? requestedIds.map(String).filter(Boolean) : []
    const ids = listed.length > 0 ? listed : ctx.workspaceRegistry.archivedSessionIds.map(String)
    const result = await deleteIds(ids)
    return { ok: true, targeted: ids.length, ...result }
  }

  async function deleteInvalid(requestedIds) {
    const listed = Array.isArray(requestedIds) ? requestedIds.map(String).filter(Boolean) : []
    let ids = listed
    if (ids.length === 0) {
      const home = dshHome()
      const live = liveIdSet(ctx)
      ids = scanSessions(home, { liveIds: live })
        .filter(row => row.lastTurnKind === 'error' && !live.has(row.id))
        .map(row => row.id)
    }
    const result = await deleteIds(ids)
    return { ok: true, targeted: ids.length, ...result }
  }

  async function deleteWorkspace(id, withSessions) {
    const registry = ctx.workspaceRegistry
    const workspace = registry.get(id)
    if (!workspace) return { ok: false, error: '工作区不存在或已被删除: ' + id }
    const title = workspace.title
    const path = workspace.path
    let sessionIds = []
    try { sessionIds = [...workspace.sessionIds].map(String) } catch { sessionIds = [] }
    let sessionsResult = null
    if (withSessions !== false) sessionsResult = await deleteIds(sessionIds)
    let deleted = false
    try {
      deleted = await registry.delete(id)
    } catch (error) {
      return { ok: false, error: '删除工作区失败: ' + msg(error), sessions: sessionsResult }
    }
    return { ok: true, id, title, path, deleted, sessions: sessionsResult }
  }

  async function renameWorkspace(id, rawTitle) {
    const registry = ctx.workspaceRegistry
    const workspace = registry.get(id)
    if (!workspace) return { ok: false, error: '工作区不存在或已被删除: ' + id }
    const title = normalizeTitle(rawTitle, 120)
    if (!title) return { ok: false, error: '工作区名称不能为空' }
    try {
      await workspace.setTitle(title)
      return { ok: true, renamed: true, id, title, live: false }
    } catch (error) {
      return { ok: false, error: '重命名工作区失败: ' + msg(error) }
    }
  }

  async function renameSession(id, rawTitle) {
    const title = normalizeTitle(rawTitle, 80)
    if (!title) return { ok: false, error: '会话标题不能为空' }
    const sessions = ctx.get('sessions')
    const live = sessions && typeof sessions.get === 'function' ? sessions.get(id) : undefined
    if (live) {
      const controller = ctx.get('sessionController')
      if (!controller || typeof controller.rename !== 'function') {
        return { ok: false, error: '当前部署缺少 sessionController，无法重命名活动会话' }
      }
      try {
        const result = await controller.rename({ sessionId: id, title })
        liveTitleOverrides.set(id, result.title)
        return { ok: true, renamed: true, live: true, id, title: result.title, seq: result.seq }
      } catch (error) {
        return { ok: false, error: '重命名失败: ' + msg(error) }
      }
    }

    const persistence = ctx.get('sessionPersistence')
    if (!persistence || typeof persistence.open !== 'function') {
      return { ok: false, error: '当前部署缺少 sessionPersistence，无法重命名冷会话' }
    }
    let handle
    try {
      handle = await persistence.open(id, 'write')
    } catch (error) {
      return { ok: false, error: '无法打开会话写入句柄: ' + msg(error) }
    }
    let header
    let inherited
    let events
    let newEvent
    try {
      const read = await handle.read()
      events = read.events
      header = handle.header
      inherited = handle.inheritedEventCount
      const lastSeq = events.length > 0 ? events[events.length - 1].seq : -1
      newEvent = {
        type: 'session/title',
        seq: lastSeq + 1,
        time: Date.now(),
        data: { title, messageSeqs: [], source: { kind: 'user' } },
      }
      await handle.append([newEvent])
      await handle.flush()
    } catch (error) {
      return { ok: false, error: '写入标题事件失败: ' + msg(error) }
    } finally {
      try { await handle.close() } catch { /* ignore */ }
    }

    // Refresh the cold projection checkpoint so the sidebar list sees the new
    // title on its next refresh; wait briefly for the write-back to land.
    const allEvents = [...events, newEvent]
    try {
      const cache = ctx.get('sessionProjectionCache')
      if (cache && typeof cache.coldSnapshot === 'function') {
        cache.coldSnapshot(header, inherited, allEvents)
        const until = Date.now() + 1500
        while (Date.now() < until) {
          try {
            const snap = cache.cachedSnapshot(header, ['title'])
            const value = snap && snap.values ? snap.values.title : undefined
            if (value === title) break
          } catch { /* ignore */ }
          await new Promise(resolve => setTimeout(resolve, 40))
        }
      }
    } catch { /* best effort */ }
    return { ok: true, renamed: true, live: false, id, title, seq: newEvent.seq }
  }

  return {
    snapshot,
    deleteSessions,
    deleteArchived,
    deleteInvalid,
    deleteWorkspace,
    deleteIds,
    renameSession,
    renameWorkspace,
  }
}

// ---- HTTP plumbing (unchanged route shape; destructive ops remain same-origin POST JSON) ----

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'))
        try { req.destroy() } catch { /* ignore */ }
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

function originAllowed(req) {
  const host = typeof req.headers.host === 'string' ? req.headers.host : ''
  const hostLocal = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)
  const site = String(req.headers['sec-fetch-site'] || '').toLowerCase()
  const origin = req.headers.origin
  if (site === 'cross-site' || site === 'same-site') return false
  if (origin === undefined || origin === '') return true
  if (origin === 'null') return hostLocal && (site === '' || site === 'none')
  if (/^app:/i.test(String(origin))) return hostLocal
  try { return new URL(origin).host === host } catch { return false }
}

export function apply(ctx) {
  const controller = createController(ctx)
  ctx.effect(() => () => { try { flushMetaCache() } catch { /* ignore */ } }, 'dsh-session-manager: flush meta cache')
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE_PATH,
    handler: async (req, res) => {
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: 'POST only' })
        return
      }
      if (!originAllowed(req)) {
        sendJson(res, 403, { ok: false, error: 'cross-origin request rejected' })
        return
      }
      const ctype = String(req.headers['content-type'] || '').toLowerCase()
      if (!ctype.includes('application/json')) {
        sendJson(res, 415, { ok: false, error: 'content-type must be application/json' })
        return
      }
      try {
        const raw = await readBody(req)
        const request = raw.trim() ? JSON.parse(raw) : {}
        const op = String(request.op || '')
        if (op === 'list') {
          sendJson(res, 200, controller.snapshot())
          return
        }
        if (op === 'deleteSessions') {
          const ids = Array.isArray(request.ids) ? request.ids.map(String) : []
          if (ids.length === 0) {
            sendJson(res, 400, { ok: false, error: 'ids 为空' })
            return
          }
          sendJson(res, 200, await controller.deleteSessions(ids))
          return
        }
        if (op === 'deleteArchived') {
          sendJson(res, 200, await controller.deleteArchived(request.ids))
          return
        }
        if (op === 'deleteInvalid') {
          sendJson(res, 200, await controller.deleteInvalid(request.ids))
          return
        }
        if (op === 'deleteWorkspace') {
          const id = String(request.id || '')
          if (!id) {
            sendJson(res, 400, { ok: false, error: '缺少 id' })
            return
          }
          const result = await controller.deleteWorkspace(id, request.withSessions !== false)
          sendJson(res, result.ok ? 200 : 400, result)
          return
        }
        if (op === 'renameSession') {
          const id = String(request.id || '')
          if (!id) {
            sendJson(res, 400, { ok: false, error: '缺少 id' })
            return
          }
          const result = await controller.renameSession(id, request.title)
          sendJson(res, result.ok ? 200 : 400, result)
          return
        }
        if (op === 'renameWorkspace') {
          const id = String(request.id || '')
          if (!id) {
            sendJson(res, 400, { ok: false, error: '缺少 id' })
            return
          }
          const result = await controller.renameWorkspace(id, request.title)
          sendJson(res, result.ok ? 200 : 400, result)
          return
        }
        sendJson(res, 400, { ok: false, error: '未知 op: ' + op })
      } catch (error) {
        sendJson(res, 500, { ok: false, error: msg(error) })
      }
    },
  }))
}
