import {WebSocketServer} from 'ws'

/** A tiny Nostr relay, so tests can run without the public ones. */
export const startRelay = () =>
  new Promise(resolve => {
    const server = new WebSocketServer({port: 0, host: '127.0.0.1'})
    const subs = new Map()
    const recent = []
    const kept = []
    const seen = []
    const made = {events: seen, late: false, connections: 0}
    const matches = (filter, event) =>
      (!filter.kinds || filter.kinds.includes(event.kind)) &&
      (!filter.since || event.created_at >= filter.since) &&
      (!filter['#p'] || event.tags.some(t => t[0] === 'p' && filter['#p'].includes(t[1]))) &&
      (!filter['#x'] || event.tags.some(t => t[0] === 'x' && filter['#x'].includes(t[1])))
    server.on('connection', ws => {
      made.connections++
      subs.set(ws, new Map())
      ws.on('close', () => subs.delete(ws))
      ws.on('message', raw => {
        const [type, a, ...filters] = JSON.parse(raw)
        if (type === 'REQ') {
          subs.get(ws).set(a, filters)
          // Some relays also hand out short-lived events a little late. Turn that on with `late`.
          for (const e of [...kept, ...recent, ...(made.late ? seen.filter(e => e.kind === 21059) : [])]) if (filters.some(f => matches(f, e))) ws.send(JSON.stringify(['EVENT', a, e]))
          ws.send(JSON.stringify(['EOSE', a]))
        } else if (type === 'CLOSE') subs.get(ws).delete(a)
        else if (type === 'EVENT') {
          // Like real relays: this kind range is short-lived, but keep a little for people who subscribe just after.
          // Calls and presence between contacts must work without that help, and their messages are really kept.
          if (a.kind === 1059) kept.push(a)
          else if (a.kind !== 21059) recent.push(a)
          if (recent.length > 200) recent.shift()
          seen.push(a)
          ws.send(JSON.stringify(['OK', a.id, true, '']))
          for (const [client, ids] of subs) for (const [id, fs] of ids) {
            if (fs.some(f => matches(f, a))) client.send(JSON.stringify(['EVENT', id, a]))
          }
        }
      })
    })
    server.on('listening', () =>
      resolve(Object.assign(made, {
        url: `ws://127.0.0.1:${server.address().port}`,
        close: () => {
          for (const c of server.clients) c.terminate()
          server.close()
        }
      })))
  })
