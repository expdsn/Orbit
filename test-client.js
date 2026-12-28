import { serve } from './web.js'
import { once } from 'node:events'
export async function demoClient(t) {
  const { server, key } = serve(null, false)
  t.after(() => server.close())
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const send = async (action, args = {}) =>
    (
      await fetch(origin + '/api', {
        method: 'POST',
        headers: { origin, 'x-zbug': key },
        body: JSON.stringify({ action, ...args }),
      })
    ).json()
  return send
}
