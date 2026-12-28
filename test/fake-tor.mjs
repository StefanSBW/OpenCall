// Stands in for Tor: says the same things, and passes every connection on to the test's relay.
// FAKE_TOR is a folder: the file `slow` there keeps it from getting ready, and `log` gets a line for each connection.
import {appendFileSync, existsSync} from 'node:fs'
import {connect, createServer} from 'node:net'
import {join} from 'node:path'

const folder = process.env.FAKE_TOR
const note = text => appendFileSync(join(folder, 'log'), `${text}\n`)
note(`pid ${process.pid}`)

const server = createServer(client => {
  client.on('error', () => {})
  client.once('data', () => {
    client.write(Buffer.from([5, 0]))
    client.once('data', ask => {
      // 3 is a name. Anything else means that the name was looked up outside Tor.
      note(ask[3] === 3 ? `name ${ask.subarray(5, 5 + ask[4])}` : `address type ${ask[3]}`)
      const relay = connect(Number(process.env.FAKE_TOR_RELAY), '127.0.0.1', () => {
        client.write(Buffer.from([5, 0, 0, 1, 0, 0, 0, 0, 0, 0]))
        client.pipe(relay).pipe(client)
      })
      relay.on('error', () => client.destroy())
      relay.on('close', () => client.destroy())
      client.on('close', () => relay.destroy())
    })
  })
}).listen(0, '127.0.0.1', () => {
  const say = text => console.log(`Dec 28 12:00:00.000 [notice] ${text}`)
  say(`Opened Socks listener connection (ready) on 127.0.0.1:${server.address().port}`)
  say('Bootstrapped 45% (requesting_descriptors): Asking for relay descriptors')
  const timer = setInterval(() => {
    if (existsSync(join(folder, 'slow'))) return
    clearInterval(timer)
    say('Bootstrapped 100% (done): Done')
  }, 100)
})
