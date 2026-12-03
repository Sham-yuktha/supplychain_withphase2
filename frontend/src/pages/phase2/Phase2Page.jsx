import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import P2Dashboard from './P2Dashboard'
import P2Predictions from './P2Predictions'
import P2MonthlyData from './P2MonthlyData'
import P2RootCause from './P2RootCause'

const SECTIONS = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'predictions', label: 'Predictions & Insights' },
  { id: 'monthly', label: 'Monthly Data' },
  { id: 'rootcause', label: 'Root Cause & Advice' },
]

export default function Phase2Page() {
  const [section, setSection] = useState('dashboard')
  const queryClient = useQueryClient()

  // If the backend is processing monthly data, watch it from every section
  const processing = useQuery({
    queryKey: ['p2-processing'],
    queryFn: () => api.p2ProcessingStatus().then(r => r.data),
    refetchInterval: (q) => (q.state.data?.active ? 4_000 : 30_000),
  })

  // When processing finishes, refresh all Phase 2 data
  const wasActive = usePrevious(processing.data?.active)
  useEffect(() => {
    if (wasActive && processing.data && !processing.data.active) {
      queryClient.invalidateQueries({ queryKey: ['p2-dashboard'] })
      queryClient.invalidateQueries({ queryKey: ['p2-predictions'] })
      queryClient.invalidateQueries({ queryKey: ['p2-monthly-context'] })
      queryClient.invalidateQueries({ queryKey: ['p2-comparison'] })
      queryClient.invalidateQueries({ queryKey: ['p2-root-cause'] })
    }
  }, [processing.data?.active, wasActive, processing.data, queryClient])

  const active = !!processing.data?.active
  const failed = !!processing.data?.failed
  const stage = processing.data?.current_stage

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto', padding: '4px 0 24px' }}>
      {/* Header */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--tp)' }}>
          Supply Chain Manager
        </div>
        <div style={{ fontSize: 11, color: 'var(--ts)', marginTop: 2 }}>
          Next month's predictions, risks, and what to do about them — in plain language.
        </div>
      </div>

      {/* Section switcher */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
        {SECTIONS.map(s => (
          <button
            key={s.id}
            onClick={() => setSection(s.id)}
            style={{
              padding: '7px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600,
              cursor: 'pointer',
              border: `1px solid ${section === s.id ? 'var(--blue)' : 'var(--b)'}`,
              background: section === s.id ? 'rgba(9,132,227,0.08)' : 'var(--s1)',
              color: section === s.id ? 'var(--blue)' : 'var(--ts)',
            }}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Processing banner (shows in every section while running) */}
      {active && (
        <div className="card" style={{
          padding: '10px 14px', marginBottom: 14, display: 'flex', alignItems: 'center',
          gap: 10, background: 'rgba(9,132,227,0.06)', borderColor: 'rgba(9,132,227,0.25)',
        }}>
          <span className="spinner" style={{ width: 14, height: 14, margin: 0 }} />
          <div>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--tp)' }}>
              Processing monthly data…
            </div>
            <div style={{ fontSize: 11, color: 'var(--ts)' }}>{stage}</div>
          </div>
        </div>
      )}
      {failed && !active && (
        <div className="card" style={{
          padding: '10px 14px', marginBottom: 14,
          background: 'rgba(214,48,49,0.06)', borderColor: 'rgba(214,48,49,0.25)',
        }}>
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--rh)' }}>
            Last processing attempt failed
          </div>
          <div style={{ fontSize: 11, color: 'var(--ts)', marginTop: 2 }}>
            {processing.data?.error || processing.data?.result?.message}
          </div>
        </div>
      )}

      {/* Sections */}
      {section === 'dashboard' && <P2Dashboard />}
      {section === 'predictions' && <P2Predictions />}
      {section === 'monthly' && <P2MonthlyData />}
      {section === 'rootcause' && <P2RootCause />}
    </div>
  )
}

function usePrevious(value) {
  const ref = useRef(undefined)
  useEffect(() => {
    ref.current = value
  }, [value])
  return ref.current
}
