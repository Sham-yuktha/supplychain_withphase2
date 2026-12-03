import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { TrendingUp, AlertTriangle, Package, Truck, Lightbulb } from 'lucide-react'

function KpiCard({ icon: Icon, label, value, sub, color }) {
  return (
    <div className="card" style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '14px 16px' }}>
      <div style={{
        width: 36, height: 36, borderRadius: 8, flexShrink: 0,
        background: color === 'critical' ? 'rgba(214,48,49,0.1)' : color === 'warning' ? 'rgba(230,126,34,0.1)' : 'rgba(0,184,148,0.1)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <Icon size={16} style={{ color: color === 'critical' ? 'var(--rh)' : color === 'warning' ? 'var(--rm)' : 'var(--rl)' }} />
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, color: 'var(--ts)', marginBottom: 2 }}>{label}</div>
        <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--tp)', lineHeight: 1.2 }}>{value ?? '—'}</div>
        {sub && <div style={{ fontSize: 10, color: 'var(--tm)', marginTop: 2 }}>{sub}</div>}
      </div>
    </div>
  )
}

export default function P2Dashboard() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['p2-dashboard'],
    queryFn: () => api.p2Dashboard().then(r => r.data),
    refetchInterval: 60_000,
  })

  if (isLoading) return <div className="spinner" style={{ margin: '60px auto' }} />
  if (error) return (
    <div className="card" style={{ color: 'var(--rh)', padding: 20 }}>
      Unable to load dashboard. Please try again.
    </div>
  )

  const k = data?.kpis || {}
  const hasData = k.predicted_demand != null || k.overall_risk != null

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Period header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--tp)' }}>
            Supply Chain Overview
          </div>
          <div style={{ fontSize: 11, color: 'var(--ts)', marginTop: 2 }}>
            {data?.period ? `Forecast period: ${data.period}` : 'Loading period…'}
            {data?.trained_through ? ` · Models trained through ${data.trained_through}` : ''}
          </div>
        </div>
        {data?.last_evaluated_period && (
          <div style={{
            fontSize: 10, padding: '3px 10px', borderRadius: 12,
            background: 'rgba(9,132,227,0.06)', color: 'var(--blue)',
            border: '1px solid rgba(9,132,227,0.2)', fontWeight: 600,
          }}>
            Last completed month: {data.last_evaluated_period}
          </div>
        )}
      </div>

      {/* KPI grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10 }}>
        <KpiCard
          icon={TrendingUp}
          label="Predicted Demand"
          value={k.predicted_demand != null ? k.predicted_demand.toLocaleString() + ' units' : '—'}
          sub={k.demand_categories ? `across ${k.demand_categories} categories` : null}
          color="good"
        />
        <KpiCard
          icon={AlertTriangle}
          label="Overall Supply Chain Risk"
          value={k.overall_risk ?? '—'}
          color={k.overall_risk_color}
        />
        <KpiCard
          icon={Truck}
          label="Late Delivery Risk"
          value={k.late_delivery_risk_pct != null ? `${k.late_delivery_risk_pct}%` : '—'}
          sub="average across categories"
          color={k.late_delivery_risk_pct > 40 ? 'critical' : k.late_delivery_risk_pct > 20 ? 'warning' : 'good'}
        />
        <KpiCard
          icon={Package}
          label="Inventory Shortage Risk"
          value={k.inventory_risk ?? '—'}
          color={k.inventory_risk_color}
        />
      </div>

      {/* No-data notice */}
      {!hasData && (
        <div className="card" style={{
          padding: '20px 24px', background: 'rgba(9,132,227,0.04)',
          borderColor: 'rgba(9,132,227,0.2)', textAlign: 'center',
        }}>
          <TrendingUp size={20} style={{ color: 'var(--blue)', marginBottom: 8 }} />
          <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--tp)', marginBottom: 4 }}>
            Waiting for the first forecast
          </div>
          <div style={{ fontSize: 11, color: 'var(--ts)', lineHeight: 1.6 }}>
            The dashboard will populate once the system generates its first prediction.
            Go to <strong>Monthly Data</strong> to upload actual data and start the cycle.
          </div>
        </div>
      )}

      {/* Insights */}
      {data?.insights?.length > 0 && (
        <div className="card" style={{ padding: '14px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
            <Lightbulb size={13} style={{ color: 'var(--blue)' }} />
            <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--tp)' }}>Key Insights</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            {data.insights.map((ins, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <span style={{
                  width: 6, height: 6, borderRadius: '50%', flexShrink: 0, marginTop: 4,
                  background: ins.severity === 'warning' ? 'var(--rm)' : 'var(--blue)',
                }} />
                <span style={{ fontSize: 11, color: 'var(--ts)', lineHeight: 1.5 }}>{ins.text}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
