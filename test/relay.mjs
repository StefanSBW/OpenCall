import {WebSocketServer} from 'ws'

/** A tiny Nostr relay, so tests can run without the public ones. */
export const startRelay = () =>
  new Promise(resolve => {
    const server = new WebSocketServer({port: 0, host: '127.0.0.1'})
    const subs = new Map()
    const recent = []
    const matches = (filter, event) =>
      (!filter.kinds || filter.kinds.includes(event.kind)) &&
      (!filter.since || event.created_at >= filter.since) &&
      (!filter['#x'] || event.tags.some(t => t[0] === 'x' && filter['#x'].includes(t[1])))
    server.on('connection', ws => {
      subs.set(ws, new Map())
      ws.on('close', () => subs.delete(ws))
      ws.on('message', raw => {
        const [type, a, ...filters] = JSON.parse(raw)
        if (type === 'REQ') {
          subs.get(ws).set(a, filters)
          for (const e of recent) if (filters.some(f => matches(f, e))) ws.send(JSON.stringify(['EVENT', a, e]))
          ws.send(JSON.stringify(['EOSE', a]))
        } else if (type === 'CLOSE') subs.get(ws).delete(a)
        else if (type === 'EVENT') {
          // Like real relays: this kind range is short-lived, but keep a little for people who subscribe just after.
          recent.push(a)
          if (recent.length > 200) recent.shift()
          ws.send(JSON.stringify(['OK', a.id, true, '']))
          for (const [client, ids] of subs) for (const [id, fs] of ids) {
            if (fs.some(f => matches(f, a))) client.send(JSON.stringify(['EVENT', id, a]))
          }
        }
      })
    })
    server.on('listening', () =>
      resolve({
        url: `ws://127.0.0.1:${server.address().port}`,
        events: recent,
        close: () => {
          for (const c of server.clients) c.terminate()
          server.close()
        }
      }))
  })
