import test from 'node:test'
import assert from 'node:assert/strict'
import { handleRequest, parseSearchOptions, extractTypes, extractSubgroups, extractList } from './worker.js'

const BASE_ENV = {
  ALLOWED_HOST: 'secret-host.example.org',
  ALLOWED_UA_PREFIX: 'dandanplay/android ',
}

const VALID_UA = { 'user-agent': 'dandanplay/android 4.1.4' }

const SAMPLE_ADV_HTML = `
<select name="team_id">
  <option value="0">全部</option>
  <option value="459">紫音動漫&amp;發佈組</option>
</select>
<select name="sort_id">
  <option value="2" style="color: red">動畫</option>
  <option value="31" style="color: #0eb9e7">季度全集</option>
</select>
`

const SAMPLE_LIST_HTML = `
<table id="topic_list"><tbody>
<tr class="">
  <td><span style="display: none;">2026/05/12 09:05</span></td>
  <td><a href="/topics/list/sort_id/2"><font color="red">動畫</font></a></td>
  <td>
    <span class="tag"><a href="/topics/list/team_id/459"> 紫音動漫</a></span>
    <a href="/topics/view/123456.html" target="_blank"> <span class="keyword">Test</span> Episode 01 </a>
  </td>
  <td><a href="magnet:?xt=urn:btih:ABCDEF1234567890"></a></td>
  <td nowrap="nowrap" align="center">512.4MB</td>
</tr>
<tr class="">
  <td><span style="display: none;">2026/05/11 08:00</span></td>
  <td><a href="/topics/list/sort_id/2"><font color="red">動畫</font></a></td>
  <td><a href="/topics/view/654321.html" target="_blank"> Expired Item </a></td>
  <td>no magnet</td>
  <td nowrap="nowrap" align="center">120MB</td>
</tr>
</tbody></table>
<a href="/topics/list/page/2?keyword=Test">下一頁</a>
`

test('gatekeeper blocks http, wrong host, POST, invalid UA, /, /self, /.env, and optional API_SECRET', async () => {
  let res = await handleRequest(new Request('http://secret-host.example.org/type', { headers: VALID_UA }), BASE_ENV)
  assert.equal(res.status, 403)

  res = await handleRequest(new Request('https://other.example.org/type', { headers: VALID_UA }), BASE_ENV)
  assert.equal(res.status, 404)

  res = await handleRequest(new Request('https://secret-host.example.org/list', { method: 'POST', headers: VALID_UA }), BASE_ENV)
  assert.equal(res.status, 405)

  res = await handleRequest(new Request('https://secret-host.example.org/type', { headers: { 'user-agent': 'Mozilla/5.0' } }), BASE_ENV)
  assert.equal(res.status, 403)

  for (const path of ['/', '/self', '/.env', '/.git/config']) {
    res = await handleRequest(new Request(`https://secret-host.example.org${path}`, { headers: VALID_UA }), BASE_ENV)
    assert.equal(res.status, 404)
  }

  const secretEnv = { ...BASE_ENV, API_SECRET: 'top-secret-key' }
  res = await handleRequest(new Request('https://secret-host.example.org/type', { headers: VALID_UA }), secretEnv)
  assert.equal(res.status, 403)

  res = await handleRequest(
    new Request('https://secret-host.example.org/type', {
      headers: { ...VALID_UA, 'x-api-key': 'top-secret-key' },
    }),
    secretEnv,
    null,
    async () => new Response(SAMPLE_ADV_HTML, { status: 200 }),
  )
  assert.equal(res.status, 200)
})

test('input validation rejects malformed percent encoding and oversized keyword', async () => {
  let res = await handleRequest(
    new Request('https://secret-host.example.org/list?keyword=%E0%A4%A', { headers: VALID_UA }),
    BASE_ENV,
  )
  assert.equal(res.status, 400)
  const body1 = await res.json()
  assert.equal(body1.error, 'invalid query encoding')

  const longKw = 'a'.repeat(201)
  res = await handleRequest(
    new Request(`https://secret-host.example.org/list?keyword=${longKw}`, { headers: VALID_UA }),
    BASE_ENV,
  )
  assert.equal(res.status, 400)
  const body2 = await res.json()
  assert.equal(body2.error, 'keyword too long')
})

test('parseSearchOptions extracts and clamps page, realtime, limit', () => {
  const parsed = parseSearchOptions('fate stay $page:999 $realtime:99 $limit:9999')
  assert.equal(parsed.keyword.trim(), 'fate stay')
  assert.deepEqual(parsed.options, { page: 10, realtime: 3, limit: 200 })

  const defaults = parseSearchOptions('frieren $realtime')
  assert.equal(defaults.keyword.trim(), 'frieren')
  assert.deepEqual(defaults.options, { page: 1, realtime: 1, limit: 200 })
})

test('HTML extraction and live /list handler produce DanDanPlay-compatible JSON and security headers', async () => {
  assert.deepEqual(extractTypes(SAMPLE_ADV_HTML), [
    { Id: 0, Name: '全部' },
    { Id: 2, Name: '動畫' },
    { Id: 31, Name: '季度全集' },
  ])
  assert.deepEqual(extractSubgroups(SAMPLE_ADV_HTML), [
    { Id: 459, Name: '紫音動漫&發佈組' },
  ])

  const parsedList = extractList(SAMPLE_LIST_HTML)
  assert.equal(parsedList.HasMore, true)
  assert.equal(parsedList.Resources.length, 2)
  assert.equal(parsedList.Resources[0].Title, 'Test Episode 01')
  assert.equal(parsedList.Resources[0].Magnet, 'magnet:?xt=urn:btih:ABCDEF1234567890')
  assert.equal(parsedList.Resources[0].PublishDate, '2026-05-12 09:05:00')
  assert.ok(parsedList.Resources[1].Magnet.startsWith('magnet'))

  let fetchedUrl = ''
  const res = await handleRequest(
    new Request('https://secret-host.example.org/list?keyword=Test%20$page:2&type=2&subgroup=459', {
      headers: VALID_UA,
    }),
    BASE_ENV,
    null,
    async url => {
      fetchedUrl = url
      return new Response(SAMPLE_LIST_HTML, { status: 200 })
    },
  )

  assert.equal(res.status, 200)
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive')
  assert.equal(res.headers.get('x-frame-options'), 'DENY')
  assert.ok(fetchedUrl.startsWith('https://share.dmhy.org/topics/list/page/2?'))
  const json = await res.json()
  assert.equal(json.HasMore, true)
  assert.equal(json.Resources.length, 2)
})
