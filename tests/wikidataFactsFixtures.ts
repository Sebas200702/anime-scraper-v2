import { createServer } from 'node:http'
import type { HttpGet } from '../src/libs/images/wikidata/http.js'

export const q = (id: string) => `http://www.wikidata.org/entity/${id}`

type Row = Record<string, string>

export const bindings = (rows: Row[]) => ({
  results: {
    bindings: rows.map((row) =>
      Object.fromEntries(
        Object.entries(row).map(([key, value]) => [key, { value }])
      )
    ),
  },
})

/** Local SPARQL endpoint: `answer(query)` gives the rows of each POST. */
export const startSparql = async (answer: (query: string) => Row[]) => {
  const queries: string[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (part) => {
      body += part
    })
    req.on('end', () => {
      const query = new URLSearchParams(body).get('query') ?? ''
      queries.push(query)
      res.setHeader('content-type', 'application/sparql-results+json')
      res.end(JSON.stringify(bindings(answer(query))))
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as { port: number }
  const http: HttpGet = async (_url, options = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/sparql`, options)
    return { status: res.status, text: await res.text(), headers: res.headers }
  }
  return { http, queries, stop: () => server.close() }
}
