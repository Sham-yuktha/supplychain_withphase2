import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Search, AlertTriangle, GitBranch, ShieldQuestion, ListChecks, Info, CheckCircle,
} from 'lucide-react'
import { api } from '../../api/client'

export default function P2RootCause() {
  const [selectedPeriod, setSelectedPeriod] = useState(null)

  const { data, isLoading, error } = useQuery({
    queryKey: ['p2-root-cause', selectedPeriod],
    queryFn: () => api.p2RootCause(selectedPeriod).then(r => r.data),
  })

  if (isLoading) return <div className="spinner" style={{ margin: '60px auto' }} />
  if (error) return (
    <div className="card" style={{ color: 'var(--rh)', padding: 20 }}>
      Could not load the root cause analysis. Please try again.
    </div>
  )

  if (!data?.available) {
    return (
      <div className="card" style={{ padding: 24, textAlign: 'center' }}>
        <Search size={20} style={{ color: 'var(--tm)', marginBottom: 8 }} />
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--tp)' }}>No analysis yet</div>
        <div style={{ fontSize: 11, color: 'var(--ts)', marginTop: 4 }}>{data?.message}</div>
      </div>
    )
  }

  const periods = data.periods || []
  const activePeriod = selectedPeriod && periods.includes(selectedPeriod)
    ? selectedPeriod : data.period

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--tp)' }}>
            What happened in {activePeriod}
          </div>
          <div style={{ fontSize: 11, color: 'var(--ts)', marginTop: 2 }}>
            Based on the comparison of predictions with actual results.
          </div>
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

      {/* What went wrong */}
      <Section icon={AlertTriangle} iconColor="var(--rh)" title="What went wrong">
        <p style={{ fontSize: 12, color: 'var(--tp)', lineHeight: 1.6, margin: 0 }}>
          {data.what_went_wrong}
        </p>
        {(data.disruptions || []).length > 0 && (
          <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
            {data.disruptions.map((d, i) => (
              <div key={i} style={{
                display: 'flex', gap: 6, alignItems: 'flex-start',
                fontSize: 11, color: 'var(--ts)',
              }}>
                <CheckCircle size={11} style={{ color: 'var(--rl)', marginTop: 2, flexShrink: 0 }} />
                <span>
                  {d.category
                    ? `${d.category} in ${d.region}: actual demand was ${Math.abs(d.deviation_pct)}% ${d.deviation_pct > 0 ? 'above' : 'below'} the prediction.`
                    : d.detail}
                  {' '}<span style={{ color: 'var(--tm)' }}>(measured)</span>
                </span>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* Contributing factors */}
      {(data.contributing_factors || []).length > 0 && (
        <Section icon={GitBranch} iconColor="var(--blue)" title="Main contributing factors">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.contributing_factors.map((f, i) => (
              <div key={i} style={{
                display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8,
                padding: '8px 10px', background: 'var(--s1)', borderRadius: 8, border: '1px solid var(--b)',
              }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--tp)' }}>{f.factor}</div>
                  <div style={{ fontSize: 10, color: 'var(--tm)', marginTop: 2 }}>{f.evidence}</div>
                </div>
                <span style={{
                  fontSize: 9, fontWeight: 700, padding: '2px 7px', borderRadius: 10, flexShrink: 0,
                  background: f.impact === 'High' ? 'rgba(214,48,49,0.08)' : 'rgba(230,126,34,0.08)',
                  color: f.impact === 'High' ? 'var(--rh)' : 'var(--rm)',
                }}>{f.impact}</span>
              </div>
            ))}
          </div>
          {(data.supply_chain_path || []).length > 0 && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 10, fontWeight: 600, color: 'var(--ts)', marginBottom: 6 }}>
                Supply chain relationship path
              </div>
              {data.supply_chain_path.map((step, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{
                    width: 16, height: 16, borderRadius: '50%', flexShrink: 0,
                    background: 'rgba(9,132,227,0.1)', color: 'var(--blue)',
                    fontSize: 9, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}>{i + 1}</span>
                  <span style={{ fontSize: 11, color: 'var(--ts)' }}>{step}</span>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      {/* What could have prevented it */}
      <Section icon={ShieldQuestion} iconColor="var(--rm)" title="What could have prevented it">
        <p style={{ fontSize: 12, color: 'var(--tp)', lineHeight: 1.6, margin: 0 }}>
          {data.what_could_have_prevented}
        </p>
        {(data.intervention_scenarios || []).length > 0 && (
          <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
            {data.intervention_scenarios.slice(0, 3).map((s, i) => (
              <div key={i} style={{
                padding: '9px 11px', borderRadius: 8, border: '1px solid var(--b)',
                background: 'rgba(230,126,34,0.04)',
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--tp)' }}>{s.action}</span>
                  <span style={{
                    fontSize: 8, fontWeight: 700, padding: '1px 6px', borderRadius: 8, flexShrink: 0,
                    background: 'rgba(230,126,34,0.1)', color: 'var(--rm)',
                  }}>ESTIMATED</span>
                </div>
                <div style={{ fontSize: 10, color: 'var(--ts)', marginTop: 4, lineHeight: 1.5 }}>
                  {s.expected_effect}
                </div>
                <div style={{ fontSize: 9, color: 'var(--tm)', marginTop: 4 }}>
                  Based on: {s.basis}
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>

      {/* Recommendations */}
      {(data.recommendations || []).length > 0 && (
        <Section icon={ListChecks} iconColor="var(--rl)" title={`Recommended actions for next month`}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {data.recommendations.map((r, i) => (
              <div key={i} style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                <span style={{
                  width: 16, height: 16, borderRadius: '50%', flexShrink: 0,
                  background: 'rgba(0,184,148,0.1)', color: 'var(--rl)',
                  fontSize: 9, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center',
                }}>{i + 1}</span>
                <span style={{ fontSize: 11, color: 'var(--ts)', lineHeight: 1.5 }}>{r}</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* Evidence note */}
      <div style={{
        display: 'flex', gap: 6, alignItems: 'flex-start', padding: '8px 10px',
        background: 'rgba(9,132,227,0.04)', borderRadius: 8, border: '1px solid rgba(9,132,227,0.15)',
      }}>
        <Info size={12} style={{ color: 'var(--blue)', flexShrink: 0, marginTop: 1 }} />
        <span style={{ fontSize: 10, color: 'var(--ts)', lineHeight: 1.5 }}>{data.evidence_note}</span>
      </div>
    </div>
  )
}

function Section({ icon: Icon, iconColor, title, children }) {
  return (
    <div className="card" style={{ padding: '14px 16px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10 }}>
        <Icon size={14} style={{ color: iconColor }} />
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--tp)' }}>{title}</span>
      </div>
      {children}
    </div>
  )
}
