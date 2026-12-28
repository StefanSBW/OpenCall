// Passes messages between the streaming services' pages and OpenCall on the same computer. Nothing goes anywhere else.
const PORTS = [47653, 47654, 47655]
const tabs = new Map() // tab id → {port, url, title, state}
let socket = null
let connecting = false
let lastTry = 0

const tell = message => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message))
const show = connected => {
  chrome.storage.session.set({connected})
  chrome.action.setBadgeText({text: connected ? '●' : ''})
  chrome.action.setBadgeBackgroundColor({color: '#5cc489'})
}

const tryPort = port =>
  new Promise(resolve => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/browser`)
    const timer = setTimeout(() => ws.close(), 2000)
    ws.onmessage = ({data}) => {
      clearTimeout(timer)
      const hello = JSON.parse(data)
      resolve(hello.type === 'hello' ? {ws, version: hello.version} : null)
    }
    ws.onerror = ws.onclose = () => {
      clearTimeout(timer)
      resolve(null)
    }
  })

/** OpenCall puts a newer extension in the same folder when it is updated. Starting again picks it up. */
const updateFrom = async version => {
  if (version === chrome.runtime.getManifest().version) return
  const {tried} = await chrome.storage.local.get('tried')
  if (tried === version) return
  await chrome.storage.local.set({tried: version})
  chrome.runtime.reload()
}

const connect = async () => {
  if (connecting || (socket && socket.readyState <= WebSocket.OPEN) || Date.now() - lastTry < 4000) return
  connecting = true
  lastTry = Date.now()
  for (const port of PORTS) {
    const found = await tryPort(port)
    if (!found) continue
    socket = found.ws
    socket.onmessage = ({data}) => {
      const {tab, ...order} = JSON.parse(data)
      tabs.get(tab)?.port.postMessage(order)
    }
    socket.onclose = () => {
      socket = null
      show(false)
    }
    show(true)
    updateFrom(found.version)
    break
  }
  connecting = false
}

chrome.runtime.onConnect.addListener(port => {
  const id = port.sender.tab?.id
  if (port.name !== 'player' || id === undefined) return
  tabs.set(id, {port})
  connect()
  port.onMessage.addListener(({url, title, state}) => {
    const tab = tabs.get(id)
    if (tab?.port !== port) return
    Object.assign(tab, {url, title, state})
    if (!socket) return connect()
    tell({type: 'tab', tab: id, url, title, state})
  })
  port.onDisconnect.addListener(() => {
    if (tabs.get(id)?.port !== port) return
    tabs.delete(id)
    tell({type: 'gone', tab: id})
  })
})
show(false)
