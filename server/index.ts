import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import dotenv from 'dotenv'
import express from 'express'
import multer from 'multer'

dotenv.config()

const app = express()
const port = Number(process.env.PORT || process.env.SERVER_PORT || 8787)
const rootDir = process.cwd()
const storageDir = process.env.STORAGE_DIR || rootDir
const dataDir = path.join(storageDir, '.data')
const uploadsDir = path.join(storageDir, 'uploads')
const distDir = path.join(rootDir, 'dist')
const tokenPath = path.join(dataDir, 'tiktok-token.json')
const oauthPath = path.join(dataDir, 'oauth-state.json')
const publicBaseUrl = trimTrailingSlash(process.env.PUBLIC_BASE_URL || '')
const clientKey = process.env.TIKTOK_CLIENT_KEY || ''
const clientSecret = process.env.TIKTOK_CLIENT_SECRET || ''
const redirectUri =
  process.env.TIKTOK_REDIRECT_URI ||
  `http://localhost:${port}/api/tiktok/oauth/callback`

type StoredToken = {
  access_token: string
  refresh_token?: string
  expires_in?: number
  refresh_expires_in?: number
  open_id?: string
  scope?: string
  token_type?: string
  saved_at: number
}

type OAuthState = {
  state: string
  codeVerifier: string
  createdAt: number
}

type TikTokApiResponse<T> = {
  data?: T
  error?: {
    code?: string
    message?: string
    log_id?: string
  }
}

const storage = multer.diskStorage({
  destination: async (_req, _file, cb) => {
    await fs.mkdir(uploadsDir, { recursive: true })
    cb(null, uploadsDir)
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.jpg'
    cb(null, `${Date.now()}-${crypto.randomUUID()}${ext}`)
  },
})

const upload = multer({
  storage,
  limits: {
    fileSize: 25 * 1024 * 1024,
    files: 35,
  },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      cb(new Error('Only image uploads are supported.'))
      return
    }
    cb(null, true)
  },
})

app.use(express.json({ limit: '1mb' }))
app.use('/uploads', express.static(uploadsDir))
app.use(express.static(distDir))

app.get('/api/config', (_req, res) => {
  res.json({
    hasTikTokCredentials: Boolean(clientKey && clientSecret),
    redirectUri,
    publicBaseUrl,
    canGeneratePublicUrls: Boolean(publicBaseUrl),
    uploadEndpoint: publicBaseUrl ? `${publicBaseUrl}/uploads/` : '',
  })
})

app.get('/api/tiktok/status', async (_req, res) => {
  const token = await readToken()
  res.json({
    connected: Boolean(token?.access_token),
    openId: token?.open_id || '',
    scope: token?.scope || '',
    expiresAt: token?.expires_in
      ? token.saved_at + token.expires_in * 1000
      : null,
  })
})

app.get('/api/tiktok/oauth/start', async (_req, res) => {
  if (!clientKey || !clientSecret) {
    res.status(400).send('Missing TIKTOK_CLIENT_KEY or TIKTOK_CLIENT_SECRET.')
    return
  }

  const state = crypto.randomBytes(18).toString('hex')
  const codeVerifier = base64Url(crypto.randomBytes(48))
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('hex')

  await writeJson<OAuthState>(oauthPath, {
    state,
    codeVerifier,
    createdAt: Date.now(),
  })

  const params = new URLSearchParams({
    client_key: clientKey,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'user.info.basic,video.upload',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  })

  res.redirect(`https://www.tiktok.com/v2/auth/authorize/?${params}`)
})

app.get('/api/tiktok/oauth/callback', async (req, res) => {
  const code = String(req.query.code || '')
  const returnedState = String(req.query.state || '')
  const savedState = await readJson<OAuthState>(oauthPath)

  if (!code || !savedState || returnedState !== savedState.state) {
    res.status(400).send('TikTok OAuth callback state did not match.')
    return
  }

  const params = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code_verifier: savedState.codeVerifier,
  })

  const response = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params,
  })
  const body = (await response.json()) as StoredToken & { error?: string }

  if (!response.ok || !body.access_token) {
    res.status(400).send(renderCallbackPage('TikTok connection failed', body))
    return
  }

  await writeJson<StoredToken>(tokenPath, {
    ...body,
    saved_at: Date.now(),
  })
  await fs.rm(oauthPath, { force: true })

  res.send(renderCallbackPage('TikTok connected', { scope: body.scope }))
})

app.post('/api/tiktok/disconnect', async (_req, res) => {
  await fs.rm(tokenPath, { force: true })
  res.json({ ok: true })
})

app.post('/api/images', upload.array('images'), (req, res) => {
  const files = (req.files || []) as Express.Multer.File[]
  res.json({
    files: files.map((file) => {
      const localUrl = `/uploads/${file.filename}`
      return {
        id: crypto.randomUUID(),
        originalName: file.originalname,
        localUrl,
        publicUrl: publicBaseUrl ? `${publicBaseUrl}${localUrl}` : '',
      }
    }),
  })
})

app.post('/api/tiktok/photo-upload', async (req, res) => {
  const token = await readFreshToken()
  if (!token?.access_token) {
    res.status(401).json({ error: 'Connect TikTok before uploading.' })
    return
  }

  const {
    title,
    description,
    photoImages,
    photoCoverIndex,
    autoAddMusic,
  } = req.body as {
    title?: string
    description?: string
    photoImages?: string[]
    photoCoverIndex?: number
    autoAddMusic?: boolean
  }

  const images = (photoImages || [])
    .map((url) => String(url || '').trim())
    .filter(Boolean)

  if (images.length < 2 || images.length > 35) {
    res
      .status(400)
      .json({ error: 'TikTok photo posts need between 2 and 35 images.' })
    return
  }

  const payload = {
    post_info: {
      title: (title || '').trim().slice(0, 90),
      description: (description || '').trim().slice(0, 4000),
    },
    source_info: {
      source: 'PULL_FROM_URL',
      photo_cover_index: clamp(Number(photoCoverIndex || 0), 0, images.length - 1),
      photo_images: images,
      auto_add_music: Boolean(autoAddMusic),
    },
    post_mode: 'MEDIA_UPLOAD',
    media_type: 'PHOTO',
  }

  const response = await fetch(
    'https://open.tiktokapis.com/v2/post/publish/content/init/',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify(payload),
    },
  )
  const body = (await response.json()) as TikTokApiResponse<{
    publish_id?: string
    share_url?: string
  }>

  if (!response.ok || body.error?.code) {
    res.status(response.ok ? 400 : response.status).json(body)
    return
  }

  res.json(body)
})

app.get('/api/tiktok/publish-status/:publishId', async (req, res) => {
  const token = await readFreshToken()
  const publishId = req.params.publishId

  if (!token?.access_token) {
    res.status(401).json({ error: 'Connect TikTok before checking status.' })
    return
  }

  const response = await fetch(
    'https://open.tiktokapis.com/v2/post/publish/status/fetch/',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token.access_token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({ publish_id: publishId }),
    },
  )

  res.status(response.status).json(await response.json())
})

app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) {
    next()
    return
  }

  res.sendFile(path.join(distDir, 'index.html'))
})

app.listen(port, () => {
  console.log(`TikTok API server listening on http://localhost:${port}`)
})

async function readFreshToken() {
  const token = await readToken()
  if (!token?.access_token || !token.refresh_token || !token.expires_in) {
    return token
  }

  const expiresAt = token.saved_at + token.expires_in * 1000
  if (Date.now() < expiresAt - 5 * 60 * 1000) {
    return token
  }

  const params = new URLSearchParams({
    client_key: clientKey,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
    refresh_token: token.refresh_token,
  })

  const response = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: params,
  })
  const body = (await response.json()) as StoredToken

  if (!response.ok || !body.access_token) {
    return token
  }

  const refreshed = {
    ...token,
    ...body,
    saved_at: Date.now(),
  }
  await writeJson<StoredToken>(tokenPath, refreshed)
  return refreshed
}

async function readToken() {
  return readJson<StoredToken>(tokenPath)
}

async function readJson<T>(filePath: string) {
  try {
    const raw = await fs.readFile(filePath, 'utf8')
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

async function writeJson<T>(filePath: string, value: T) {
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  await fs.writeFile(filePath, JSON.stringify(value, null, 2))
}

function base64Url(value: Buffer) {
  return value
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '')
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, Number.isFinite(value) ? value : min))
}

function trimTrailingSlash(value: string) {
  return value.replace(/\/+$/, '')
}

function renderCallbackPage(title: string, data: unknown) {
  return `
<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${title}</title>
    <style>
      body { font-family: Inter, ui-sans-serif, system-ui, sans-serif; margin: 40px; color: #111; }
      pre { background: #f5f5f5; padding: 16px; border-radius: 8px; overflow: auto; }
    </style>
  </head>
  <body>
    <h1>${title}</h1>
    <p>You can close this tab and return to the draft builder.</p>
    <pre>${escapeHtml(JSON.stringify(data, null, 2))}</pre>
    <script>setTimeout(() => window.close(), 1200)</script>
  </body>
</html>`
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
}
