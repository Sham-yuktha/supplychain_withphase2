import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell } from 'recharts'
import { Info } from 'lucide-react'

const RISK_COLOR = { High: 'var(--rh)', Medium: 'var(--rm)', Low: 'var(--rl)' }
const RISK_BG   = { High: 'rgba(214,48,49,0.08)', Medium: 'rgba(230,126,34,0.08)', Low: 'rgba(0,184,148,0.08)' }

function RiskBadge({ level }) {
  return (
    <span style={{
      fontSize: 9, fontWeight: 700, padding: '2px 7px', borderRadius: 10,
      background: RISK_BG[level] || 'var(--s2)',
      color: RISK_COLOR[level] || 'var(--ts)',
      border: `1px solid ${RISK_COLOR[level] || 'var(--b)'}30`,
    }}>{level}</span>
  )
}

export default function P2Predictions() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['p2-predictions'],
    queryFn: () => api.p2Predictions().then(r => r.data),
    refetchInterval: 120_000,
  })

  if (isLoading) return <div className="spinner" style={{ margin: '60px auto' }} />
  if (error) return (
    <div className="card" style={{ color: 'var(--rh)', padding: 20 }}>
      Unable to load predictions. Please try again.
    </div>
  )

  const s = data?.summary || {}
  const forecasts = data?.forecasts || []

  if (forecasts.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--tp)' }}>Predictions</div>
          <div style={{ fontSize: 11, color: 'var(--ts)', marginTop: 2 }}>
            {data?.target_period ? `For ${data.target_period}` : 'Next available period'}
          </div>
        </div>
        <div className="card" style={{ padding: '24px', textAlign: 'center' }}>
          <Info size={20} style={{ color: 'var(--blue)', marginBottom: 8 }} />
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--tp)', marginBottom: 4 }}>
            No predictions available yet
          </div>
          <div style={{ fontSize: 11, color: 'var(--ts)', lineHeight: 1.6, maxWidth: 320, margin: '0 auto' }}>
            {data?.explanation || 'Predictions will appear here once the first monthly cycle runs. Upload actual data in the Monthly Data section to begin.'}
          </div>
        </div>
      </div>
    )
  }

  // Chart data: top 12 by predicted demand
  const chartData = [...forecasts]
    .filter(f => f.predicted_demand != null)
    .sort((a, b) => (b.predicted_demand || 0) - (a.predicted_demand || 0))
    .slice(0, 12)
    .map(f => ({
      name: f.category.length > 14 ? f.category.slice(0, 13) + '…' : f.category,
      demand: Math.round(f.predicted_demand || 0),
      risk: f.late_delivery_risk,
    }))

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Header */}
      <div>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--tp)' }}>
          Predictions for {data?.target_period || '—'}
        </div>
        <div style={{ fontSize: 11, color: 'var(--ts)', marginTop: 2 }}>
          {s.total_categories ? `${s.total_categories} categories · ` : ''}
          {s.high_risk_count ? `${s.high_risk_count} high risk · ` : ''}
          {s.medium_risk_count ? `${s.medium_risk_count} medium risk · ` : ''}
          {s.low_risk_count ? `${s.low_risk_count} low risk` : ''}
        </div>
      </div>

      {/* Demand chart */}
      {chartData.length > 0 && (
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--tp)', marginBottom: 10 }}>
            Predicted Demand by Category
          </div>
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={chartData} margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
              <XAxis dataKey="name" tick={{ fontSize: 9, fill: 'var(--ts)' }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 9, fill: 'var(--ts)' }} axisLine={false} tickLine={false} width={40} />
              <Tooltip
                contentStyle={{ background: 'var(--s1)', border: '1px solid var(--b)', borderRadius: 6, fontSize: 11 }}
                formatter={(v) => [v.toLocaleString() + ' units', 'Predicted demand']}
              />
              <Bar dataKey="demand" radius={[3, 3, 0, 0]}>
                {chartData.map((entry, i) => (
                  <Cell key={i} fill={RISK_COLOR[entry.risk] || 'var(--blue)'} fillOpacity={0.75} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          <div style={{ display: 'flex', gap: 12, marginTop: 6, justifyContent: 'center' }}>
            {['High', 'Medium', 'Low'].map(r => (
              <span key={r} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 9, color: 'var(--ts)' }}>
                <span style={{ width: 8, height: 8, borderRadius: 2, background: RISK_COLOR[r] }} />
                {r} risk
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Why explanation */}
      {data?.explanation && (
        <div className="card" style={{ padding: '14px 16px', background: 'rgba(9,132,227,0.04)', borderColor: 'rgba(9,132,227,0.2)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
            <Info size={13} style={{ color: 'var(--blue)' }} />
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--tp)' }}>Why the system predicts these risks</span>
          </div>
          <p style={{ fontSize: 11, color: 'var(--ts)', lineHeight: 1.6, margin: 0 }}>{data.explanation}</p>
          {data.evidence?.length > 0 && (
            <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {data.evidence.map((ev, i) => (
                <div key={i} style={{ fontSize: 10, color: 'var(--tm)', paddingLeft: 8, borderLeft: '2px solid var(--b)' }}>
                  {ev}
                </div>
              ))}
            </div>
          )}
          {data.trained_through && (
            <div style={{ marginTop: 8, fontSize: 9, color: 'var(--tm)' }}>
              Prediction confidence: {Math.round((data.overall_confidence || 0) * 100)}% · models trained through {data.trained_through}
            </div>
          )}
        </div>
      )}

      {/* Forecast table */}
      {forecasts.length > 0 && (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--b)', fontSize: 11, fontWeight: 600, color: 'var(--tp)' }}>
            Category Breakdown
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
              <thead>
                <tr style={{ background: 'var(--s1)' }}>
                  {['Category', 'Region', 'Predicted Demand', 'Late Delivery Risk', 'Supplier Risk', 'Inventory Risk'].map(h => (
                    <th key={h} style={{ padding: '7px 12px', textAlign: 'left', fontWeight: 600, color: 'var(--ts)', whiteSpace: 'nowrap', borderBottom: '1px solid var(--b)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {forecasts.slice(0, 30).map((f, i) => (
                  <tr key={i} style={{ borderBottom: '1px solid var(--b)' }}
                    onMouseEnter={e => e.currentTarget.style.background = 'var(--s1)'}
                    onMouseLeave={e => e.currentTarget.style.background = 'transparent'}
                  >
                    <td style={{ padding: '7px 12px', color: 'var(--tp)', fontWeight: 500 }}>{f.category}</td>
                    <td style={{ padding: '7px 12px', color: 'var(--ts)' }}>{f.region}</td>
                    <td style={{ padding: '7px 12px', color: 'var(--tp)' }}>
                      {f.predicted_demand != null ? Math.round(f.predicted_demand).toLocaleString() : '—'}
                    </td>
                    <td style={{ padding: '7px 12px' }}><RiskBadge level={f.late_delivery_risk} /></td>
                    <td style={{ padding: '7px 12px' }}><RiskBadge level={f.supplier_risk} /></td>
                    <td style={{ padding: '7px 12px' }}><RiskBadge level={f.inventory_risk} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
