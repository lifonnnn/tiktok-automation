import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Cloud,
  Copy,
  ImagePlus,
  Loader2,
  LogOut,
  Music2,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Unplug,
} from 'lucide-react'
import './App.css'

type AppConfig = {
  hasTikTokCredentials: boolean
  redirectUri: string
  publicBaseUrl: string
  canGeneratePublicUrls: boolean
  uploadEndpoint: string
}

type TikTokStatus = {
  connected: boolean
  openId: string
  scope: string
  expiresAt: number | null
}

type Slide = {
  id: string
  originalName: string
  localUrl: string
  publicUrl: string
}

type UploadResponse = {
  files: Slide[]
}

type PublishResponse = {
  data?: {
    publish_id?: string
    share_url?: string
  }
  error?: {
    code?: string
    message?: string
    log_id?: string
  }
}

const draftPresets = [
  'Product drop',
  'Before / after',
  'Behind the scenes',
  'Customer story',
]

const savedDraft = readSavedDraft()

function App() {
  const [config, setConfig] = useState<AppConfig | null>(null)
  const [status, setStatus] = useState<TikTokStatus | null>(null)
  const [slides, setSlides] = useState<Slide[]>([])
  const [title, setTitle] = useState(savedDraft.title)
  const [caption, setCaption] = useState(savedDraft.caption)
  const [coverIndex, setCoverIndex] = useState(0)
  const [autoMusic, setAutoMusic] = useState(savedDraft.autoMusic)
  const [manualUrl, setManualUrl] = useState('')
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState('')
  const [publishId, setPublishId] = useState('')

  useEffect(() => {
    void Promise.all([loadConfig(), loadStatus()])
  }, [])

  useEffect(() => {
    window.localStorage.setItem(
      'tiktok-draft-builder',
      JSON.stringify({ title, caption, autoMusic }),
    )
  }, [title, caption, autoMusic])

  const readyUrls = useMemo(
    () => slides.map((slide) => slide.publicUrl.trim()).filter(Boolean),
    [slides],
  )

  const canSubmit =
    Boolean(status?.connected) &&
    readyUrls.length >= 2 &&
    readyUrls.length === slides.length &&
    !busy

  async function loadConfig() {
    const response = await fetch('/api/config')
    setConfig(await response.json())
  }

  async function loadStatus() {
    const response = await fetch('/api/tiktok/status')
    setStatus(await response.json())
  }

  async function uploadImages(files: FileList | null) {
    if (!files?.length) return
    setBusy('uploading')
    setNotice('')

    try {
      const body = new FormData()
      Array.from(files).forEach((file) => body.append('images', file))
      const response = await fetch('/api/images', { method: 'POST', body })
      const payload = (await response.json()) as UploadResponse
      setSlides((current) => [...current, ...payload.files])
      setNotice(`Added ${payload.files.length} image${payload.files.length === 1 ? '' : 's'}.`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Image upload failed.')
    } finally {
      setBusy('')
    }
  }

  function addManualUrl() {
    const url = manualUrl.trim()
    if (!url) return
    let parsedUrl: URL
    try {
      parsedUrl = new URL(url)
    } catch {
      setNotice('Paste a valid public image URL.')
      return
    }
    setSlides((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        originalName: parsedUrl.pathname.split('/').pop() || 'Hosted image',
        localUrl: url,
        publicUrl: url,
      },
    ])
    setManualUrl('')
  }

  function updateSlide(id: string, patch: Partial<Slide>) {
    setSlides((current) =>
      current.map((slide) => (slide.id === id ? { ...slide, ...patch } : slide)),
    )
  }

  function moveSlide(index: number, direction: -1 | 1) {
    setSlides((current) => {
      const next = [...current]
      const target = index + direction
      if (target < 0 || target >= next.length) return next
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
    setCoverIndex((current) => Math.max(0, Math.min(slides.length - 1, current)))
  }

  function removeSlide(id: string) {
    setSlides((current) => current.filter((slide) => slide.id !== id))
    setCoverIndex(0)
  }

  async function sendToTikTok() {
    setBusy('submitting')
    setNotice('')
    setPublishId('')

    try {
      const response = await fetch('/api/tiktok/photo-upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          description: caption,
          photoImages: slides.map((slide) => slide.publicUrl.trim()),
          photoCoverIndex: coverIndex,
          autoAddMusic: autoMusic,
        }),
      })
      const payload = (await response.json()) as PublishResponse

      if (!response.ok || payload.error) {
        throw new Error(
          payload.error?.message ||
            payload.error?.code ||
            'TikTok rejected the upload request.',
        )
      }

      const nextPublishId = payload.data?.publish_id || ''
      setPublishId(nextPublishId)
      setNotice(
        nextPublishId
          ? `Sent to TikTok. Publish ID: ${nextPublishId}`
          : 'Sent to TikTok.',
      )
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'TikTok upload failed.')
    } finally {
      setBusy('')
    }
  }

  async function checkPublishStatus() {
    if (!publishId) return
    setBusy('checking')
    try {
      const response = await fetch(`/api/tiktok/publish-status/${publishId}`)
      const payload = await response.json()
      setNotice(JSON.stringify(payload, null, 2))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Status check failed.')
    } finally {
      setBusy('')
    }
  }

  async function disconnect() {
    await fetch('/api/tiktok/disconnect', { method: 'POST' })
    await loadStatus()
  }

  return (
    <main className="app-shell">
      <aside className="sidebar" aria-label="Draft presets">
        <div className="brand-row">
          <div className="brand-mark">TT</div>
          <div>
            <h1>TikTok Draft Builder</h1>
            <p>Photo slideshow upload</p>
          </div>
        </div>

        <nav className="draft-list">
          {draftPresets.map((preset, index) => (
            <button
              className={index === 0 ? 'draft-item active' : 'draft-item'}
              key={preset}
              type="button"
              onClick={() => setTitle(preset)}
            >
              <span>{preset}</span>
              <small>{index + 4} slides</small>
            </button>
          ))}
        </nav>

        <div className="setup-box">
          <Cloud size={18} aria-hidden />
          <p>
            TikTok fetches photo posts from public URLs. Set{' '}
            <code>PUBLIC_BASE_URL</code> to a verified domain or paste hosted
            image URLs.
          </p>
        </div>
      </aside>

      <section className="workspace" aria-label="Slideshow workspace">
        <header className="topbar">
          <div>
            <p className="eyeline">Workspace</p>
            <h2>Assemble the slideshow</h2>
          </div>
          <div className="top-actions">
            <button className="ghost-button" type="button" onClick={loadStatus}>
              <RefreshCw size={16} aria-hidden />
              Refresh
            </button>
            <a className="primary-link" href="/api/tiktok/oauth/start">
              <CheckCircle2 size={16} aria-hidden />
              Connect TikTok
            </a>
          </div>
        </header>

        <label className="dropzone">
          <input
            accept="image/*"
            multiple
            type="file"
            onChange={(event) => void uploadImages(event.target.files)}
          />
          <ImagePlus size={28} aria-hidden />
          <strong>Select laptop images</strong>
          <span>Images are copied into this app, then mapped to public URLs.</span>
        </label>

        <div className="manual-url-row">
          <input
            placeholder="Paste a verified public image URL"
            type="url"
            value={manualUrl}
            onChange={(event) => setManualUrl(event.target.value)}
          />
          <button type="button" onClick={addManualUrl}>
            <Plus size={16} aria-hidden />
            Add URL
          </button>
        </div>

        <div className="slide-grid">
          {slides.map((slide, index) => (
            <article
              className={coverIndex === index ? 'slide-card cover' : 'slide-card'}
              key={slide.id}
            >
              <div className="thumb-frame">
                <img
                  src={slide.localUrl}
                  alt=""
                  onError={(event) => {
                    event.currentTarget.hidden = true
                  }}
                />
                <span>{String(index + 1).padStart(2, '0')}</span>
              </div>
              <div className="slide-meta">
                <strong>{slide.originalName}</strong>
                <input
                  aria-label={`Public URL for slide ${index + 1}`}
                  placeholder="Public URL required by TikTok"
                  value={slide.publicUrl}
                  onChange={(event) =>
                    updateSlide(slide.id, { publicUrl: event.target.value })
                  }
                />
              </div>
              <div className="slide-actions">
                <button
                  title="Move earlier"
                  type="button"
                  onClick={() => moveSlide(index, -1)}
                >
                  <ArrowUp size={15} aria-hidden />
                </button>
                <button
                  title="Move later"
                  type="button"
                  onClick={() => moveSlide(index, 1)}
                >
                  <ArrowDown size={15} aria-hidden />
                </button>
                <button
                  title="Use as cover"
                  type="button"
                  onClick={() => setCoverIndex(index)}
                >
                  <Copy size={15} aria-hidden />
                </button>
                <button
                  title="Remove"
                  type="button"
                  onClick={() => removeSlide(slide.id)}
                >
                  <Trash2 size={15} aria-hidden />
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <aside className="inspector" aria-label="TikTok settings">
        <section className="panel connection-panel">
          <div className="panel-title">
            {status?.connected ? (
              <CheckCircle2 className="ok" size={18} aria-hidden />
            ) : (
              <Unplug className="muted-icon" size={18} aria-hidden />
            )}
            <h2>TikTok</h2>
          </div>
          <p>{status?.connected ? 'Connected for media upload.' : 'Not connected.'}</p>
          <dl>
            <div>
              <dt>Credentials</dt>
              <dd>{config?.hasTikTokCredentials ? 'Configured' : 'Missing'}</dd>
            </div>
            <div>
              <dt>Public base</dt>
              <dd>{config?.publicBaseUrl || 'Not set'}</dd>
            </div>
          </dl>
          {status?.connected && (
            <button className="ghost-button full" type="button" onClick={disconnect}>
              <LogOut size={16} aria-hidden />
              Disconnect
            </button>
          )}
        </section>

        <section className="panel">
          <label>
            <span>Title</span>
            <input
              maxLength={90}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label>
            <span>Caption</span>
            <textarea
              maxLength={4000}
              rows={8}
              value={caption}
              onChange={(event) => setCaption(event.target.value)}
              placeholder="Caption and hashtags"
            />
          </label>
          <label className="toggle">
            <input
              checked={autoMusic}
              type="checkbox"
              onChange={(event) => setAutoMusic(event.target.checked)}
            />
            <Music2 size={16} aria-hidden />
            <span>Let TikTok auto-add music</span>
          </label>
        </section>

        <section className="panel summary-panel">
          <div className="meter-row">
            <span>Slides</span>
            <strong>{slides.length}/35</strong>
          </div>
          <div className="meter-row">
            <span>Ready URLs</span>
            <strong>{readyUrls.length}/{slides.length}</strong>
          </div>
          <button
            className="submit-button"
            disabled={!canSubmit}
            type="button"
            onClick={() => void sendToTikTok()}
          >
            {busy === 'submitting' ? (
              <Loader2 className="spin" size={17} aria-hidden />
            ) : (
              <Send size={17} aria-hidden />
            )}
            Send to TikTok Inbox
          </button>
          {publishId && (
            <button
              className="ghost-button full"
              type="button"
              onClick={() => void checkPublishStatus()}
            >
              <RefreshCw size={16} aria-hidden />
              Check upload status
            </button>
          )}
          {notice && <pre className="notice">{notice}</pre>}
        </section>
      </aside>
    </main>
  )
}

function readSavedDraft() {
  const fallback = {
    title: 'New slideshow',
    caption: '',
    autoMusic: true,
  }

  try {
    const saved = window.localStorage.getItem('tiktok-draft-builder')
    if (!saved) return fallback
    const parsed = JSON.parse(saved) as Partial<typeof fallback>
    return {
      title: parsed.title || fallback.title,
      caption: parsed.caption || fallback.caption,
      autoMusic: parsed.autoMusic ?? fallback.autoMusic,
    }
  } catch {
    window.localStorage.removeItem('tiktok-draft-builder')
    return fallback
  }
}

export default App
