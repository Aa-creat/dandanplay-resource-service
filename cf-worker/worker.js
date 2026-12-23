const DMHY_BASE = 'https://share.dmhy.org'
const DMHY = {
  type_and_subgroup_url: `${DMHY_BASE}/topics/advanced-search?team_id=0&sort_id=0&orderby=`,
  list_url_prefix: `${DMHY_BASE}/topics/list/page/`,
  index_url_prefix: `${DMHY_BASE}/topics/list/page/`,
}

const UPSTREAM_TIMEOUT_MS = 8000
const MAX_UPSTREAM_BYTES = 5 * 1024 * 1024
const MAX_UPSTREAM_REDIRECTS = 3
const MAX_KEYWORD_LEN = 200
const MAX_TYPE_ID = 9999
const MAX_SUBGROUP_ID = 99999
const MAX_PAGE = 10
const MAX_REALTIME = 3
const MAX_LIMIT = 200

const CACHE_TTL = {
  type: 43200,
  subgroup: 43200,
  list: 180,
  listRealtime: 30,
}

const SECURITY_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'content-security-policy': "default-src 'none'",
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
}

const BARE_404_HEADERS = {
  'x-robots-tag': 'noindex, nofollow, noarchive',
  'x-content-type-options': 'nosniff',
}

/**
 * Fallback placeholders compatible with DanDanPlayForAndroid.
 * Note: Magnet must start with "magnet" to avoid StringIndexOutOfBoundsException
 * in Android MagnetUtils.getMagnetHash.
 */
const UNKNOWN = {
  Title: '未能成功解析标题',
  TypeId: -2,
  TypeName: '未能成功解析类别',
  SubgroupId: -1,
  SubgroupName: '未知字幕组',
  Magnet: 'magnet_not_found_未能成功解析磁力链接或磁力链接不存在',
  PageUrl: '未能成功解析资源发布页面',
  FileSize: '未能成功解析资源大小',
  PublishDate: '1970-01-01 08:00:00',
}

const REGEX = {
  Subgroups: /<option value="(\d+)">(.+?)<\/option>/gim,
  Types: /<option value="(\d+)" style="color: [\w#]+">(.+?)<\/option>/gim,
  List: {
    HasMore: /href=.*下一頁<\/a>/gim,
    Resources: /<tr class="">(.*?)<\/tr>/gis,
    TypeId: /href="\/topics\/list\/sort_id\/(\d+)"/gim,
    TypeName: /<font color=[\w#]+>(.+)<\/font>/gim,
    SubgroupId: /href="\/topics\/list\/team_id\/(\d+)"/gim,
    SubgroupName: /\s+(.*)<\/a><\/span>/gim,
    Magnet: /href="(magnet:\?xt=urn:btih:.+?)"/gim,
    PageUrl: /href="(.+?)"\s*target="_blank"/gim,
    FileSize: /<td.*>([\w\.]+B)<\/td>/gim,
    PublishDate: /<span style="display: none;">([\d\/ :]+)<\/span>/gim,
    Title: /target="_blank" ?>(.+?)<\/a>/gis,
    TitleReplacer: /<span class="keyword">(.*?)<\/span>/gi,
  },
}

const OPTION_DEFAULTS = {
  UNUSED: { realtime: 0, page: 1, limit: 200 },
  UNASSIGNED: { realtime: 1, page: 1, limit: 80 },
  UNDEFINED: 1,
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false
  }
  const len = Math.max(a.length, b.length)
  let diff = a.length ^ b.length
  for (let i = 0; i < len; i++) {
    const ca = i < a.length ? a.charCodeAt(i) : 0
    const cb = i < b.length ? b.charCodeAt(i) : 0
    diff |= ca ^ cb
  }
  return diff === 0
}

function jsonResponse(payload, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      ...extraHeaders,
    },
  })
}

function jsonError(status, message) {
  return jsonResponse({ error: message }, status, { 'cache-control': 'no-store' })
}

function clampInt(raw, min, max, fallback = 0) {
  if (raw === null || raw === undefined || raw === '') return fallback
  if (!/^\d+$/.test(raw)) return fallback
  const n = Number(raw)
  if (!Number.isSafeInteger(n)) return fallback
  return Math.min(Math.max(n, min), max)
}

export function parseSearchOptions(searchStr) {
  const options = {}
  const keyword = searchStr
    .replace(/(?: |^)\$([a-z]+)(?::(\d+))?(?=\s|$)/g, (_match, optionName, optionValue) => {
      const value = parseInt(optionValue, 10)
      options[optionName] = Number.isNaN(value)
        ? OPTION_DEFAULTS.UNASSIGNED[optionName] || OPTION_DEFAULTS.UNDEFINED
        : value
      return ''
    })
    .replace(/\$\$/g, '$')

  return {
    keyword,
    options: {
      realtime: Math.min(Math.max(options.realtime || OPTION_DEFAULTS.UNUSED.realtime, 0), MAX_REALTIME),
      page: Math.min(Math.max(options.page || OPTION_DEFAULTS.UNUSED.page, 1), MAX_PAGE),
      limit: Math.min(Math.max(options.limit || OPTION_DEFAULTS.UNUSED.limit, 1), MAX_LIMIT),
    },
  }
}

function extractFirst(text, regex) {
  regex.lastIndex = 0
  const result = regex.exec(text)
  regex.lastIndex = 0
  return result === null ? null : result[1]
}

function extractAll(text, regex, receivers) {
  const matches = Array.from(text.matchAll(regex), match => {
    if (!receivers || !receivers.length) return match[1]
    const info = {}
    const count = Math.min(receivers.length, match.length - 1)
    for (let i = 0; i < count; i++) {
      info[receivers[i]] = match[i + 1]
    }
    return info
  })
  return matches.length === 0 ? null : matches
}

function formatPublishDate(raw) {
  if (!raw) return UNKNOWN.PublishDate
  try {
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw.trim())
    if (m) {
      const pad = v => String(v).padStart(2, '0')
      return `${m[1]}-${pad(m[2])}-${pad(m[3])} ${pad(m[4])}:${pad(m[5])}:${pad(m[6] || '00')}`
    }
    const d = new Date(raw)
    if (Number.isNaN(d.getTime())) return UNKNOWN.PublishDate
    const pad = v => String(v).padStart(2, '0')
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  } catch {
    return UNKNOWN.PublishDate
  }
}

function sanitizePageUrl(rawPageUrl) {
  if (typeof rawPageUrl !== 'string') return UNKNOWN.PageUrl
  const trimmed = rawPageUrl.trim()
  if (!trimmed.startsWith('/topics/view/')) return UNKNOWN.PageUrl
  try {
    const parsed = new URL(trimmed, DMHY_BASE)
    if (parsed.origin !== DMHY_BASE || !parsed.pathname.startsWith('/topics/view/')) {
      return UNKNOWN.PageUrl
    }
    return parsed.href
  } catch {
    return UNKNOWN.PageUrl
  }
}

export function extractSubgroups(html) {
  const decodedHtml = html.replace(/&amp;/gi, '&')
  const rawSubgroups = extractAll(decodedHtml, REGEX.Subgroups, ['Id', 'Name'])
  if (rawSubgroups === null) return []
  const subgroups = rawSubgroups.map(item => ({ Id: parseInt(item.Id, 10), Name: item.Name }))
  subgroups.shift()
  return subgroups
}

export function extractTypes(html) {
  const rawTypes = extractAll(html, REGEX.Types, ['Id', 'Name'])
  if (rawTypes === null) return []
  const types = rawTypes.map(item => ({ Id: parseInt(item.Id, 10), Name: item.Name }))
  types.unshift({ Id: 0, Name: '全部' })
  return types
}

function extractListItem(element) {
  const Title = extractFirst(element, REGEX.List.Title)
  const TypeId = extractFirst(element, REGEX.List.TypeId)
  const TypeName = extractFirst(element, REGEX.List.TypeName)
  const SubgroupId = extractFirst(element, REGEX.List.SubgroupId)
  const SubgroupName = extractFirst(element, REGEX.List.SubgroupName)
  const Magnet = extractFirst(element, REGEX.List.Magnet)
  const PageUrl = extractFirst(element, REGEX.List.PageUrl)
  const FileSize = extractFirst(element, REGEX.List.FileSize)
  const PublishDate = extractFirst(element, REGEX.List.PublishDate)

  return {
    Title: Title === null ? UNKNOWN.Title : Title.trim().replace(REGEX.List.TitleReplacer, '$1'),
    TypeId: Number(TypeId) || UNKNOWN.TypeId,
    TypeName: TypeName || UNKNOWN.TypeName,
    SubgroupId: Number(SubgroupId) || UNKNOWN.SubgroupId,
    SubgroupName: SubgroupName || UNKNOWN.SubgroupName,
    Magnet: Magnet || UNKNOWN.Magnet,
    PageUrl: sanitizePageUrl(PageUrl),
    FileSize: FileSize || UNKNOWN.FileSize,
    PublishDate: PublishDate === null ? UNKNOWN.PublishDate : formatPublishDate(PublishDate),
  }
}

export function extractList(html) {
  const result = {
    HasMore: extractFirst(html, REGEX.List.HasMore) !== null,
    Resources: [],
  }
  const elements = extractAll(html, REGEX.List.Resources, [])
  if (elements === null) return result
  for (const el of elements) {
    result.Resources.push(extractListItem(el))
  }
  return result
}

function extractExtraRealtime(html, keyword, subgroup, type, originalResources) {
  const elements = extractAll(html, REGEX.List.Resources, [])
  if (elements === null) return []

  const words = keyword.trim() ? keyword.trim().split(/\s+/).map(w => w.toLowerCase()) : []
  const seenUrls = new Set(originalResources.map(item => item.PageUrl))
  const extra = []
  for (const el of elements) {
    const res = extractListItem(el)
    const lowerTitle = res.Title.toLowerCase()
    const isKeywordMatched = words.every(word => lowerTitle.includes(word))
    const isSubgroupMatched = subgroup === 0 ? true : res.SubgroupId === subgroup
    const isTypeMatched = type === 0 ? true : res.TypeId === type
    if (isKeywordMatched && isSubgroupMatched && isTypeMatched && !seenUrls.has(res.PageUrl)) {
      seenUrls.add(res.PageUrl)
      extra.push(res)
    }
  }
  return extra
}

async function readTextWithLimit(res, maxBytes) {
  const contentLengthHeader = res.headers && typeof res.headers.get === 'function'
    ? res.headers.get('content-length')
    : null
  if (contentLengthHeader && /^\d+$/.test(contentLengthHeader) && Number(contentLengthHeader) > maxBytes) {
    throw new Error('Upstream response too large')
  }

  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let totalBytes = 0
    let text = ''
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        totalBytes += value.byteLength
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new Error('Upstream response too large')
        }
        text += decoder.decode(value, { stream: true })
      }
      text += decoder.decode()
      return text
    } finally {
      reader.releaseLock()
    }
  }

  const text = await res.text()
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new Error('Upstream response too large')
  }
  return text
}

async function fetchDmhy(targetUrl, fetcher = fetch) {
  let currentUrl = targetUrl
  for (let redirects = 0; redirects <= MAX_UPSTREAM_REDIRECTS; redirects++) {
    if (!currentUrl.startsWith(`${DMHY_BASE}/`)) {
      throw new Error('Blocked non-allowlisted upstream URL')
    }
    const res = await fetcher(currentUrl, {
      headers: {
        accept: 'text/html;charset=utf-8',
        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    })

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers && typeof res.headers.get === 'function'
        ? res.headers.get('location')
        : null
      if (!location || redirects === MAX_UPSTREAM_REDIRECTS) {
        throw new Error(`Upstream redirect rejected (${res.status})`)
      }
      let nextUrl
      try {
        nextUrl = new URL(location, currentUrl)
      } catch {
        throw new Error('Invalid upstream redirect URL')
      }
      if (nextUrl.origin !== DMHY_BASE) {
        throw new Error('Blocked cross-origin upstream redirect')
      }
      currentUrl = nextUrl.href
      continue
    }

    if (!res.ok) {
      throw new Error(`Upstream status ${res.status}`)
    }
    return await readTextWithLimit(res, MAX_UPSTREAM_BYTES)
  }
  throw new Error('Too many upstream redirects')
}

function buildListUpstreamUrl(page, keyword, type, subgroup) {
  return `${DMHY.list_url_prefix}${page}?keyword=${encodeURIComponent(keyword)}&sort_id=${type}&team_id=${subgroup}&order=date-desc`
}

export async function handleRequest(request, env = {}, ctx = null, fetcher = fetch) {
  let url
  try {
    url = new URL(request.url)
  } catch {
    return jsonError(400, 'invalid request url')
  }

  // 1. Defense-in-depth protocol, host, method, UA & optional API key checks
  if (url.protocol !== 'https:') {
    return new Response(null, { status: 403, headers: BARE_404_HEADERS })
  }

  if (env.ALLOWED_HOST && url.hostname.toLowerCase() !== env.ALLOWED_HOST.trim().toLowerCase()) {
    return new Response(null, { status: 404, headers: BARE_404_HEADERS })
  }

  if (request.method !== 'GET') {
    return new Response(null, {
      status: 405,
      headers: { Allow: 'GET', ...BARE_404_HEADERS },
    })
  }

  const uaPrefix = env.ALLOWED_UA_PREFIX || 'dandanplay/android '
  const ua = request.headers.get('user-agent') || ''
  if (!ua.startsWith(uaPrefix)) {
    return new Response(null, { status: 403, headers: BARE_404_HEADERS })
  }

  if (env.API_SECRET) {
    const provided = request.headers.get('x-api-key') || ''
    if (!constantTimeEqual(provided, env.API_SECRET)) {
      return new Response(null, { status: 403, headers: BARE_404_HEADERS })
    }
  }

  // 2. Strict route allowlist (no /, no /self)
  const pathname = url.pathname
  if (pathname !== '/type' && pathname !== '/subgroup' && pathname !== '/list') {
    return new Response(null, { status: 404, headers: BARE_404_HEADERS })
  }

  // 3. Validate query encoding & extract parameters for /list
  let canonicalCacheUrl
  let ttl
  let rawKeyword = ''
  let type = 0
  let subgroup = 0
  let parsedOptions = OPTION_DEFAULTS.UNUSED
  let parsedKeyword = ''

  if (pathname === '/list') {
    try {
      decodeURIComponent(url.search)
    } catch {
      return jsonError(400, 'invalid query encoding')
    }

    rawKeyword = url.searchParams.get('keyword') || ''
    if (rawKeyword.length > MAX_KEYWORD_LEN) {
      return jsonError(400, 'keyword too long')
    }

    type = clampInt(url.searchParams.get('type'), 0, MAX_TYPE_ID, 0)
    subgroup = clampInt(url.searchParams.get('subgroup'), 0, MAX_SUBGROUP_ID, 0)

    const parsed = parseSearchOptions(rawKeyword)
    parsedKeyword = parsed.keyword
    parsedOptions = parsed.options

    ttl = parsedOptions.realtime > 0 ? CACHE_TTL.listRealtime : CACHE_TTL.list
    const normalizedKeyword = parsedKeyword.trim().replace(/\s+/g, ' ')
    canonicalCacheUrl = `https://cache.internal/list?keyword=${encodeURIComponent(normalizedKeyword)}&type=${type}&subgroup=${subgroup}&page=${parsedOptions.page}&realtime=${parsedOptions.realtime}&limit=${parsedOptions.limit}`
  } else {
    ttl = CACHE_TTL[pathname === '/type' ? 'type' : 'subgroup']
    canonicalCacheUrl = `https://cache.internal${pathname}`
  }

  // 4. Edge cache lookup
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null
  const cacheKey = new Request(canonicalCacheUrl, { method: 'GET' })
  if (cache) {
    const cached = await cache.match(cacheKey)
    if (cached) {
      const hitHeaders = new Headers(cached.headers)
      hitHeaders.set('x-cache', 'HIT')
      return new Response(cached.body, {
        status: cached.status,
        headers: hitHeaders,
      })
    }
  }

  // 5. Fetch and parse upstream DMHY response
  try {
    let payload
    if (pathname === '/type') {
      const html = await fetchDmhy(DMHY.type_and_subgroup_url, fetcher)
      payload = { Types: extractTypes(html) }
    } else if (pathname === '/subgroup') {
      const html = await fetchDmhy(DMHY.type_and_subgroup_url, fetcher)
      payload = { Subgroups: extractSubgroups(html) }
    } else {
      const listUrl = buildListUpstreamUrl(parsedOptions.page, parsedKeyword, type, subgroup)
      const realtimeUrl = parsedOptions.realtime > 0
        ? `${DMHY.index_url_prefix}${parsedOptions.realtime}`
        : null
      const [listHtml, realtimeHtml] = await Promise.all([
        fetchDmhy(listUrl, fetcher),
        realtimeUrl ? fetchDmhy(realtimeUrl, fetcher) : Promise.resolve(null),
      ])
      const result = extractList(listHtml)

      if (realtimeHtml !== null) {
        const extra = extractExtraRealtime(
          realtimeHtml,
          parsedKeyword,
          subgroup,
          type,
          result.Resources,
        )
        result.Resources = extra.concat(result.Resources)
      }

      if (result.Resources.length > parsedOptions.limit) {
        result.Resources = result.Resources.slice(0, parsedOptions.limit)
      }
      payload = result
    }

    const res = jsonResponse(payload, 200, {
      'cache-control': `public, max-age=${ttl}`,
      'x-cache': 'MISS',
    })

    if (cache && ctx && typeof ctx.waitUntil === 'function') {
      ctx.waitUntil(cache.put(cacheKey, res.clone()))
    }

    return res
  } catch {
    return jsonError(502, 'upstream unavailable')
  }
}

export default {
  async fetch(request, env, ctx) {
    return handleRequest(request, env, ctx)
  },
}
