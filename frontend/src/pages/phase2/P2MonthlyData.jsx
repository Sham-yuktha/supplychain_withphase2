import { useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts'
import { UploadCloud, CheckCircle, XCircle, Clock, FileSpreadsheet } from 'lucide-react'
import { api } from '../../api/client'

const STAGE_ICON = {
  completed: CheckCircle,
  running: Clock,
  failed: XCircle,
  pending: Clock,
}
const STAGE_COLOR = {
  completed: 'var(--rl)',
  running: 'var(--blue)',
  failed: 'var(--rh)',
  pending: 'var(--ts)',
}

export default function P2MonthlyData() {
  const queryClient = useQueryClient()
  const [file, setFile] = useState(null)
  const [dragOver, setDragOver] = useState(false)
  const [msg, setMsg] = useState(null) // {type: 'success'|'error', text}
  const [selectedPeriod, setSelectedPeriod] = useState(null)
  const inputRef = useRef(null)

  const ctx = useQuery({
    queryKey: ['p2-monthly-context'],
    queryFn: () => api.p2MonthlyContext().then(r => r.data),
    refetchInterval: (q) => (q.state.data?.processing?.active ? 5_000 : 60_000),
  })

  const processing = ctx.data?.processing || {}
  const expected = ctx.data?.expected_period || ''

  const uploadMut = useMutation({
    mutationFn: () => api.p2UploadActuals(file, expected),
    onSuccess: (res) => {
      setMsg({ type: 'success', text: res.data?.message || 'Upload accepted.' })
      setFile(null)
      queryClient.invalidateQueries({ queryKey: ['p2-monthly-context'] })
      queryClient.invalidateQueries({ queryKey: ['p2-processing'] })
    },
    onError: (err) => {
      setMsg({
        type: 'error',
        // The axios interceptor normalises the error to { message, status }
        // so err.message carries the server's detail string.
        text: err.message || err.response?.data?.detail || 'Upload failed. Please check the file and try again.',
      })
    },
  })

  const comparison = useQuery({
    queryKey: ['p2-comparison', selectedPeriod],
    queryFn: () => api.p2Comparison(selectedPeriod).then(r => r.data),
    enabled: !processing.active,
    // Re-fetch when processing just finished
    staleTime: processing.done ? 0 : 30_000,
  })

  const periods = comparison.data?.periods || []
  const activePeriod = selectedPeriod && periods.includes(selectedPeriod)
    ? selectedPeriod
    : (comparison.data?.period || periods[periods.length - 1])

  const chartData = (comparison.data?.records || [])
    .filter(r => r.predicted != null)
    .sort((a, b) => Math.abs(b.deviation_pct || 0) - Math.abs(a.deviation_pct || 0))
    .slice(0, 12)
    .map(r => ({
      name: (r.label || '').length > 18 ? r.label.slice(0, 17) + '…' : (r.label || ''),
      predicted: Math.round(r.predicted),
      actual: Math.round(r.actual),
    }))

  const m = comparison.data?.metrics || {}

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Upload card */}
      <div className="card" style={{ padding: '16px' }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--tp)', marginBottom: 4 }}>
          Upload this month's actual data
        </div>
        <div style={{ fontSize: 11, color: 'var(--ts)', marginBottom: 12 }}>
          {expected
            ? <>The system is waiting for the actual results of <b>{expected}</b>. Upload the CSV for that month.</>
            : 'Waiting for the system to finish the current cycle.'}
        </div>

        <div
          className="upload-zone"
          style={{
            display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8,
            padding: '22px 16px', borderRadius: 10, cursor: 'pointer',
            border: `2px dashed ${dragOver ? 'var(--blue)' : 'var(--b)'}`,
            background: dragOver ? 'rgba(9,132,227,0.05)' : 'var(--s1)',
            opacity: processing.active ? 0.5 : 1,
            pointerEvents: processing.active ? 'none' : 'auto',
          }}
          onClick={() => inputRef.current?.click()}
          onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            e.preventDefault(); setDragOver(false)
            const f = e.dataTransfer.files?.[0]
            if (f) setFile(f)
          }}
        >
          <UploadCloud size={22} style={{ color: 'var(--blue)' }} />
          <div style={{ fontSize: 12, color: 'var(--ts)' }}>
            {file
              ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--tp)' }}>
                  <FileSpreadsheet size={13} /> {file.name}
                </span>
              : 'Drag & drop the monthly CSV here, or click to choose a file'}
          </div>
          <input
            ref={inputRef}
            type="file"
            accept=".csv"
            style={{ display: 'none' }}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) setFile(f) }}
          />
        </div>

        <button
          className="btn"
          disabled={!file || !expected || processing.active || uploadMut.isPending}
          onClick={() => uploadMut.mutate()}
          style={{
            marginTop: 10, width: '100%', padding: '9px 14px', borderRadius: 8,
            fontSize: 12, fontWeight: 600, cursor: 'pointer',
            background: (!file || processing.active) ? 'var(--s2)' : 'var(--blue)',
            color: (!file || processing.active) ? 'var(--ts)' : '#fff',
            border: 'none',
          }}
        >
          {uploadMut.isPending ? 'Uploading…' : `Upload actuals for ${expected || '—'}`}
        </button>

        {msg && (
          <div style={{
            marginTop: 10, padding: '9px 12px', borderRadius: 8, fontSize: 11,
            background: msg.type === 'success' ? 'rgba(0,184,148,0.08)' : 'rgba(214,48,49,0.08)',
            color: msg.type === 'success' ? 'var(--rl)' : 'var(--rh)',
            border: `1px solid ${msg.type === 'success' ? 'rgba(0,184,148,0.25)' : 'rgba(214,48,49,0.25)'}`,
          }}>
            {msg.text}
          </div>
        )}
      </div>

      {/* Processing stages */}
      {(processing.active || (processing.stages || []).length > 0) && (
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--tp)', marginBottom: 10 }}>
            {processing.active ? 'Processing this month (this can take a few minutes)' : 'Last processing run'}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {(processing.stages || []).map(s => {
              const Icon = STAGE_ICON[s.status] || Clock
              return (
                <div key={s.key} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon size={13} style={{ color: STAGE_COLOR[s.status], flexShrink: 0 }} />
                  <span style={{
                    fontSize: 11,
                    color: s.status === 'pending' ? 'var(--tm)' : 'var(--tp)',
                    fontWeight: s.status === 'running' ? 600 : 400,
                  }}>{s.label}</span>
                  {s.status === 'running' && (
                    <span className="spinner" style={{ width: 10, height: 10, margin: 0 }} />
                  )}
                  {s.status === 'failed' && s.error && (
                    <span style={{ fontSize: 10, color: 'var(--rh)' }}>{s.error}</span>
                  )}
                </div>
              )
            })}
          </div>
          {processing.result?.message && !processing.active && (
            <div style={{
              marginTop: 10, padding: '9px 12px', borderRadius: 8, fontSize: 11,
              background: processing.failed ? 'rgba(214,48,49,0.08)' : 'rgba(0,184,148,0.08)',
              color: processing.failed ? 'var(--rh)' : 'var(--rl)',
              border: `1px solid ${processing.failed ? 'rgba(214,48,49,0.25)' : 'rgba(0,184,148,0.25)'}`,
            }}>
              {processing.result.message}
            </div>
          )}
        </div>
      )}

      {/* Comparison */}
      {comparison.isLoading && <div className="spinner" style={{ margin: '30px auto' }} />}
      {comparison.data && !comparison.data.available && (
        <div className="card" style={{ padding: 20, fontSize: 11, color: 'var(--ts)' }}>
          {comparison.data.message}
        </div>
      )}
      {comparison.data?.available && (
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--tp)' }}>
              Predicted vs Actual — {activePeriod}
            </div>
            {periods.length > 1 && (
              <select
                value={activePeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                style={{
                  fontSize: 11, padding: '4px 8px', borderRadius: 6,
                  background: 'var(--s1)', color: 'var(--tp)', border: '1px solid var(--b)',
                }}
              >
                {periods.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            )}
          </div>

          {/* Summary metrics in plain language */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            {m.demand_mape != null && (
              <Metric label="Average error" value={`${Math.round(m.demand_mape)}%`}
                hint="how far predictions were from actual demand, on average" />
            )}
            {m.matched_keys != null && (
              <Metric label="Comparisons made" value={m.matched_keys}
                hint="category-region pairs predicted and measured" />
            )}
            {m.worst_deviation?.category && (
              <Metric label="Biggest miss"
                value={`${m.worst_deviation.category} (${m.worst_deviation.deviation_pct}%)`}
                hint={`in ${m.worst_deviation.region || '—'}`} />
            )}
          </div>

          {chartData.length > 0 && (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={chartData} margin={{ top: 4, right: 8, left: 0, bottom: 18 }}>
                <XAxis dataKey="name" tick={{ fontSize: 9, fill: 'var(--ts)' }} angle={-25} textAnchor="end" interval={0} />
                <YAxis tick={{ fontSize: 9, fill: 'var(--ts)' }} width={44} />
                <Tooltip
                  contentStyle={{ background: 'var(--s1)', border: '1px solid var(--b)', borderRadius: 6, fontSize: 11 }}
                />
                <Legend wrapperStyle={{ fontSize: 10 }} />
                <Bar dataKey="predicted" name="Predicted" fill="var(--blue)" fillOpacity={0.75} radius={[3, 3, 0, 0]} />
                <Bar dataKey="actual" name="Actual" fill="#00b894" fillOpacity={0.8} radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
          <div style={{ fontSize: 10, color: 'var(--tm)', marginTop: 6 }}>
            Showing the 12 category-region pairs with the largest differences.
          </div>
        </div>
      )}
    </div>
  )
}

function Metric({ label, value, hint }) {
  return (
    <div style={{
      flex: '1 1 150px', background: 'var(--s1)', borderRadius: 8, padding: '8px 12px',
      border: '1px solid var(--b)',
    }}>
      <div style={{ fontSize: 10, color: 'var(--ts)' }}>{label}</div>
      <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--tp)' }}>{value}</div>
      {hint && <div style={{ fontSize: 9, color: 'var(--tm)', marginTop: 1 }}>{hint}</div>}
    </div>
  )
}
