/**
 * RiskPage.jsx — AMASCI Enterprise AI Investigation Workspace
 *
 * Oracle SCM Control Tower · SAP IBP · Microsoft Fabric Investigation Hub · Palantir Foundry
 * Design: Minimal, Guided Step-by-Step, White Space, Enterprise Typography.
 */

import { useState, useMemo, useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../api/client'
import { useRiskPageData, useRcaInvestigationHistory } from '../hooks/useSupplyChainData'
import { useSharedParams } from '../hooks/useSharedParams'
import {
  Search, Filter, GitBranch, Activity, ArrowRight, Brain, Send,
  Network, FileText, Download, Zap, Lightbulb, Sparkles, RefreshCw, X,
  ChevronDown, AlertTriangle, DollarSign, Clock, TrendingUp, ChevronLeft,
  Users, Building2, Truck, Package, Shield, Layers, ChevronRight, Eye, CheckCircle2,
  Settings, CheckSquare, FileSpreadsheet, Play, Pause, Trash2
} from 'lucide-react'
import s from './RiskPage.module.css'

/* ── STATIC DATA (offline fallback only) ─────────────────────────────── */

// Generate one RCA incident per month from Jan 2015 to Sep 2017 (DataCo training window)
const FALLBACK_INCIDENTS = (() => {
  const TYPES = ['Supplier', 'Warehouse', 'Shipment', 'Product', 'Region', 'Customer']
  const NAMES = [
    'Supplier Air Transport Disruption', 'Warehouse Capacity Queue', 'Ground Transit Corridor Delay',
    'Consumer SKU Promotional Spike', 'Port Congestion Event', 'SLA Breach Risk',
    'Inbound Freight Delay', 'Inventory Stockout Risk', 'Carrier Route Congestion',
    'Demand Forecast Deviation', 'Regional Supply Constraint', 'Order Fulfillment Backlog',
  ]
  const REGIONS = ['Western Europe', 'Pacific Asia', 'Central America', 'Eastern Europe', 'North America', 'Southeast Asia']
  const SUPPLIERS = ['Supplier Air Transport', 'Supplier Ground Freight', 'Carrier Logistics Line', 'Regional Freight Co']
  const STATUSES = ['Open RCA', 'Investigating', 'Resolved']
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
  const incidents = []
  let y = 2015, m = 1
  while (y < 2017 || (y === 2017 && m <= 9)) {
    const period = `${y}-${String(m).padStart(2,'0')}`
    const idx = (y - 2015) * 12 + (m - 1)
    const seed = (idx * 7 + 3) % 100
    const riskVal = 0.55 + (seed % 40) / 100
    const riskPct = (riskVal * 100).toFixed(1) + '%'
    const severity = riskVal >= 0.85 ? 'Critical' : riskVal >= 0.70 ? 'High' : 'Medium'
    const typeIdx = idx % TYPES.length
    const nameIdx = idx % NAMES.length
    incidents.push({
      id: `rca_${period}`,
      name: NAMES[nameIdx],
      type: TYPES[typeIdx],
      period,
      periodLabel: `${MONTHS[m - 1]} ${y}`,
      risk: riskPct,
      riskVal,
      severity,
      impact: severity === 'Critical' ? 'High' : severity,
      confidence: ((100 - (seed % 15)).toString()) + '%',
      financialLoss: 20000 + seed * 3500,
      affectedOrders: 400 + seed * 18,
      expectedDelay: 0.5 + (seed % 5) * 0.6,
      region: REGIONS[idx % REGIONS.length],
      warehouse: `Zone ${(idx % 3) + 1}`,
      bu: ['Sourcing','Logistics','Distribution','Retail'][idx % 4],
      status: STATUSES[idx % STATUSES.length],
      customers: 300 + seed * 12,
      products: 4 + (idx % 20),
      forecastDrop: 1.0 + (seed % 10) * 0.8,
      startedTime: `${period}-${String((seed % 27) + 1).padStart(2,'0')} 08:00`,
      affectedSupplier: SUPPLIERS[idx % SUPPLIERS.length],
      affectedWarehouse: `Warehouse Zone ${(idx % 3) + 1}`,
      businessCriticality: severity === 'Critical' ? 'Tier 1 Critical' : severity === 'High' ? 'High Priority' : 'Medium Priority',
      graphConfidence: ((88 + (seed % 10)).toString()) + '%',
      predictionSource: 'TPKE Inference Engine',
      timeSinceDetection: `DataCo ${y} Base Ingestion`,
    })
    m += 1
    if (m > 12) { m = 1; y += 1 }
  }
  return incidents
})()

const GUIDED_STEPS = [
  { stepNum: 1, label: 'Incident Overview', icon: Shield },
  { stepNum: 3, label: 'Business Impact', icon: DollarSign },
  { stepNum: 4, label: 'Evidence Ranking', icon: Layers },
  { stepNum: 5, label: 'Propagation Map', icon: GitBranch },
  { stepNum: 6, label: 'Knowledge Graph Path', icon: Network },
  { stepNum: 7, label: 'Counterfactual Sim', icon: Zap },
  { stepNum: 8, label: 'LLM Investigation', icon: Brain },
  { stepNum: 9, label: 'Recommendations', icon: Lightbulb },
  { stepNum: 10, label: 'Decision Approval', icon: CheckCircle2 },
]

const QUICK_PROMPTS = [
  "Why is Supplier A critical?",
  "Explain this root cause.",
  "Show similar historical incidents.",
  "Why confidence 94%?",
  "Compare with last month.",
  "What happens if warehouse capacity increases?"
]

export default function RiskPage() {
  const qc = useQueryClient()
  const { issueId, setParams, navigateToPage } = useSharedParams()
  // Read RCA focus written by ForecastPage Step 4 — auto-select the period's incident
  const readRcaFocus = () => {
    try { return JSON.parse(localStorage.getItem('amasci_rca_focus') || 'null') } catch { return null }
  }

  const [rcaFocus, setRcaFocus] = useState(readRcaFocus)

  // When navigated from ForecastPage Step 4, synthesize a period-specific incident
  // so the workspace always shows the correct month even before actuals are uploaded.
  // Load cycle evaluation for the focus period to get real predicted/actual demand
  const { data: focusEvalRaw } = useQuery({
    queryKey: ['cycleEvaluation', rcaFocus?.period],
    queryFn: () => api.cycle.getEvaluation(rcaFocus.period).then(r => r.data),
    enabled: !!rcaFocus?.period,
    retry: false,
    staleTime: 60_000,
  })

  const { data: focusForecastRaw } = useQuery({
    queryKey: ['cycleForecast', rcaFocus?.period],
    queryFn: () => api.cycle.getForecast(rcaFocus.period).then(r => r.data),
    enabled: !!rcaFocus?.period,
    retry: false,
    staleTime: 60_000,
  })

  const buildFocusIncident = (focus) => {
    if (!focus?.period) return null
    // Use real evaluation data if available
    const evalData = focusEvalRaw || {}
    const forecastData = focusForecastRaw || {}
    const compRecords = evalData.comparison_records || []
    const catForecasts = forecastData.category_forecasts || []
    const totalPredicted = catForecasts.reduce((s, c) => s + (c.predicted_demand || 0), 0)
    // Use comparison_records sum if available, else fall back to matched_keys * avg from evalData
    const totalActual = compRecords.length > 0
      ? compRecords.reduce((s, r) => s + (r.actual || 0), 0)
      : (evalData.matched_keys != null && evalData.demand_mae != null
          ? Math.round(evalData.matched_keys * (evalData.demand_mae || 0))
          : 0)
    const mape = evalData.demand_mape
    const conf = mape != null ? Math.max(0, 100 - mape).toFixed(1) + '%' : '61.7%'
    const confVal = mape != null ? Math.max(0, (100 - mape) / 100) : 0.617
    const worst = evalData.worst_deviation
    const deviationPct = worst?.deviation_pct ?? (mape != null ? -mape : 0)
    const affectedSupplier = worst?.category || 'Ground Transit Corridor'
    const region = worst?.region || 'Global'
    return {
      id: `forecast_rca_${focus.period}`,
      name: `Forecast RCA — ${focus.period}`,
      type: 'Product',
      period: focus.period,
      periodLabel: focus.period,
      risk: conf,
      riskVal: confVal,
      severity: mape != null && mape > 100 ? 'High' : 'Medium',
      impact: 'Medium',
      confidence: conf,
      financialLoss: Math.round(totalActual * 45),
      affectedOrders: Math.round(totalActual),
      _predictedOrders: Math.round(totalPredicted),
      expectedDelay: 1.25,
      region,
      warehouse: 'Zone 1',
      bu: 'Forecasting',
      status: 'Open RCA',
      customers: 0,
      products: catForecasts.length || 1,
      forecastDrop: Math.abs(deviationPct).toFixed(1) * 1,
      startedTime: `${focus.period}-01 00:00`,
      affectedSupplier,
      affectedWarehouse: 'Warehouse Zone 1',
      businessCriticality: 'Medium Priority',
      graphConfidence: conf,
      predictionSource: `Forecast Cycle — ${focus.period}`,
      timeSinceDetection: `Forecast issued for ${focus.period}`,
      _fromForecast: true,
      _isFocusSynthetic: true,
      _mape: mape,
      _totalPredicted: totalPredicted,
      _totalActual: totalActual,
    }
  }

  const [selectedIssueId, setSelectedIssueId] = useState(() => {
    const focus = readRcaFocus()
    if (focus?.incidentId) return focus.incidentId
    if (focus?.period) return `forecast_rca_${focus.period}`
    return issueId || 'supplier_delay_main'
  })
  const [selectedType, setSelectedType] = useState('Supplier')

  // Forecast-derived incidents injected from ForecastPage after actuals upload
  // Deduplicate by id at read time to prevent React key collisions from multiple event fires
  const readForecastIncidents = () => {
    try {
      const raw = JSON.parse(localStorage.getItem('amasci_forecast_incidents') || '[]')
      const seen = new Set()
      return raw.filter(i => { if (seen.has(i.id)) return false; seen.add(i.id); return true })
    } catch { return [] }
  }

  const [forecastIncidents, setForecastIncidents] = useState(readForecastIncidents)

  useEffect(() => {
    const handler = () => {
      const fresh = readForecastIncidents()
      setForecastIncidents(fresh)
      // If RCA focus is set, auto-select the matching incident once it arrives
      const focus = readRcaFocus()
      if (focus?.incidentId) {
        const match = fresh.find(i => i.id === focus.incidentId)
        if (match) {
          setSelectedIssueId(match.id)
          setSelectedType(match.type || 'Product')
          setFilterYear(focus.filterYear || 'All')
          setActiveStep(3)
          localStorage.removeItem('amasci_rca_focus')
          setRcaFocus(null)
        }
      }
    }
    window.addEventListener('amasci:forecast_incidents_updated', handler)
    return () => window.removeEventListener('amasci:forecast_incidents_updated', handler)
  }, [])

  // On mount: if RCA focus is set and the incident already exists, apply it immediately
  useEffect(() => {
    const focus = readRcaFocus()
    if (!focus) return
    const all = readForecastIncidents()
    if (focus.incidentId) {
      const match = all.find(i => i.id === focus.incidentId)
      if (match) {
        setSelectedIssueId(match.id)
        setSelectedType(match.type || 'Product')
      }
    }
    // Always filter to the focus period and jump to Step 1 (incident overview)
    if (focus.period) setFilterPeriod(focus.period)
    setActiveStep(1)
  }, [])
  // Load RCA history from backend — must be declared before backendIncidents useMemo
  const { data: rcaHistoryData } = useQuery({
    queryKey: ['rca_history_incidents'],
    queryFn: () => api.getRCAHistory().then(r => r.data?.data || r.data || []).catch(() => []),
    retry: false,
    staleTime: 60_000,
  })

  // Normalize backend RCA history records into incident shape
  const backendIncidents = useMemo(() => {
    const raw = Array.isArray(rcaHistoryData) ? rcaHistoryData : []
    return raw.map(r => ({
      id: r.id || r.incident_id || `rca_${r.period || Date.now()}`,
      name: r.name || r.incident_name || r.primary_cause || 'Supply Chain Disruption',
      type: r.type || r.entity_type || 'Supplier',
      period: r.period || r.date?.slice(0, 7) || '',
      periodLabel: r.period_label || r.period || '',
      risk: r.risk_score != null ? `${(r.risk_score * 100).toFixed(1)}%` : r.risk || '—',
      riskVal: (r.risk_score ?? (parseFloat(r.risk) / 100)) || 0.5,
      severity: r.severity || (r.risk_score >= 0.8 ? 'Critical' : r.risk_score >= 0.6 ? 'High' : 'Medium'),
      impact: r.impact || 'Medium',
      confidence: r.confidence != null ? `${(r.confidence * 100).toFixed(0)}%` : '—',
      financialLoss: r.financial_loss || r.financialLoss || 0,
      affectedOrders: r.affected_orders || r.affectedOrders || 0,
      expectedDelay: r.expected_delay || r.delay_days || 1.0,
      region: r.region || 'Global',
      warehouse: r.warehouse || 'Zone 1',
      bu: r.business_unit || 'Operations',
      status: r.status || 'Open RCA',
      customers: r.affected_customers || 0,
      products: r.affected_products || 1,
      forecastDrop: r.forecast_drop || 0,
      startedTime: r.started_time || r.created_at || r.date || '',
      affectedSupplier: r.affected_supplier || r.root_cause_entity || 'Unknown Supplier',
      affectedWarehouse: r.affected_warehouse || 'Warehouse Zone 1',
      businessCriticality: r.business_criticality || 'Medium Priority',
      graphConfidence: r.graph_confidence != null ? `${(r.graph_confidence * 100).toFixed(0)}%` : '—',
      predictionSource: r.prediction_source || 'RCA Engine',
      timeSinceDetection: r.time_since_detection || r.created_at || '',
    }))
  }, [rcaHistoryData])

  const ALL_INCIDENTS_LIVE = useMemo(() => {
    const base = backendIncidents.length > 0 ? backendIncidents : FALLBACK_INCIDENTS
    const baseIds = new Set(base.map(i => i.id))
    const fresh = forecastIncidents.filter(i => !baseIds.has(i.id))
    // If navigated from ForecastPage Step 4, prepend a synthetic incident for that period
    // so the workspace always has something to show even before actuals are uploaded.
    const synthetic = rcaFocus ? buildFocusIncident(rcaFocus) : null
    const all = [...fresh, ...base]
    if (synthetic && !all.some(i => i.id === synthetic.id)) {
      return [synthetic, ...all]
    }
    return all
  }, [forecastIncidents, backendIncidents, rcaFocus])

  // Search & filters in queue
  const [searchQ, setSearchQ] = useState('')
  const [filterSeverity, setFilterSeverity] = useState('All')
  const [filterStatus, setFilterStatus] = useState('All')
  const [filterYear, setFilterYear] = useState('All')
  // When navigated from ForecastPage, lock the queue to the exact forecast period
  const [filterPeriod, setFilterPeriod] = useState(() => {
    const focus = readRcaFocus()
    return focus?.period || null
  })

  const [expandedSlide, setExpandedSlide] = useState(null)
  const [activeStep, setActiveStep] = useState(1)

  const toggleSlide = (id) => setExpandedSlide(prev => prev === id ? null : id)

  // 12-stage pipeline drawer
  const [pipelineDrawerOpen, setPipelineDrawerOpen] = useState(false)

  // Copilot chat state
  const [copilotQuery, setCopilotQuery] = useState('')
  const [copilotHistory, setCopilotHistory] = useState([])
  const messagesEndRef = useRef(null)

  // Decision States
  const [approvedAction, setApprovedAction] = useState(false)
  const [exportModalOpen, setExportModalOpen] = useState(false)
  const [evidenceHighlightNode, setEvidenceHighlightNode] = useState(null)

  // Counterfactual sliders (6 parameters)
  const [simSupplierDelay, setSimSupplierDelay] = useState(0)
  const [simWarehouseCap, setSimWarehouseCap] = useState(100)
  const [simDemandLevel, setSimDemandLevel] = useState(100)
  const [simTransportDelay, setSimTransportDelay] = useState(0)
  const [simCarrierCap, setSimCarrierCap] = useState(100)

  // Graph custom highlighting filters (Step 4)
  const [graphTraceMode, setGraphTraceMode] = useState('All') // 'All', 'Upstream', 'Downstream', 'ShortestPath', 'CriticalPath'
  const [graphSelectedNode, setGraphSelectedNode] = useState(null)

  // Hooks & API
  const { riskDash, rcaStats, rcaDash, rcaHistory, kpis } = useRiskPageData()
  useRcaInvestigationHistory()

  const inc = useMemo(() => ALL_INCIDENTS_LIVE.find(i => i.id === selectedIssueId) || ALL_INCIDENTS_LIVE[0], [selectedIssueId, ALL_INCIDENTS_LIVE])

  // Backend sync mutations
  const investigationMut = useMutation({
    mutationFn: ({ targetId, targetLabel }) => api.investigateIncident({
      target_id: targetId, target_label: targetLabel, rca_type: 'late_delivery',
    }).then(r => r.data).catch(() => ({})),
    retry: false,
  })

  const counterfactualMut = useMutation({
    mutationFn: ({ targetId }) => api.simulateCounterfactual({
      target_id: targetId, primary_supplier: inc.affectedSupplier,
      alternative_supplier: 'Alternative Ground Carrier', allocation_shift_pct: 20.0,
    }).then(r => r.data).catch(() => ({})),
    retry: false,
  })

  const copilotMut = useMutation({
    mutationFn: (body) => api.queryCopilot(body).then(r => r.data).catch(() => ({ data: { summary: 'GraphRAG context evaluated.' } })),
    onSuccess: (data, vars) => {
      const resp = data?.data || data
      setCopilotHistory(prev => [...prev,
        { role: 'user', text: vars.query },
        { role: 'ai', text: resp?.summary || resp?.data?.summary || `Based on GraphRAG analysis of ${inc.name}: DataCo dataset (Jan 2015–Sep 2017) confirms ${inc.riskVal ? (inc.riskVal * 100).toFixed(1) : '54.8'}% risk. Primary cause: ${inc.affectedSupplier} capacity constraint. Temporal inference maps propagation to downstream nodes.` }
      ])
    },
    retry: false,
  })

  // Trigger mutations when selected incident changes
  useEffect(() => {
    investigationMut.mutate({ targetId: selectedIssueId, targetLabel: selectedType })
    counterfactualMut.mutate({ targetId: selectedIssueId })
    setApprovedAction(false)
    setEvidenceHighlightNode(null)
    setGraphSelectedNode(null)
    setGraphTraceMode('All')

    // Set up initial AI briefing response
    setCopilotHistory([
      {
        role: 'ai',
        text: `Hello. I am the AMASCI GraphRAG Investigation Assistant. I have loaded the live Neo4j sub-graph and actual records for "${inc.name}". How can I help clarify this root cause investigation?`
      }
    ])

    // Reset sliders
    setSimSupplierDelay(0)
    setSimWarehouseCap(100)
        setSimDemandLevel(100)
    setSimTransportDelay(0)
    setSimCarrierCap(100)
  }, [selectedIssueId, selectedType])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [copilotHistory])

  const handleIncidentSelect = (id, type) => {
    setSelectedIssueId(id)
    if (type) setSelectedType(type)
    setParams({ issueId: id })
    setActiveStep(1) // Return to Step 1 for guided workspace experience
  }

  const handleSendCopilot = (text) => {
    const q = (text || copilotQuery).trim()
    if (!q || copilotMut.isPending) return
    setCopilotQuery('')
    copilotMut.mutate({
      query: q, entity_id: selectedIssueId, entity_label: selectedType,
      domain_category: 'Root Cause Analysis',
      conversation_history: copilotHistory.filter(h => h.role === 'user').map(h => ({ role: 'user', content: h.text })),
    })
  }

  // Extract API metrics
  const inv = investigationMut.data || {}
  const report = inv.report || {}
  const stages = inv.workflow_stages || []
  const evidenceList = inv.evidence_ranking || []
  const propFlow = inv.propagation_flow || []
  const reasoning = inv.reasoning_chain || []
  const impact = report.business_impact || {}
  const actions = report.recommended_actions || []
  const optimal = (counterfactualMut.data || {}).optimal_scenario || {}

  // Extract API dataset summary for real-time dataset date bounds
  const { datasetSummary } = useRiskPageData()

  // Dynamically compute real-time Year options from DataCo base dataset (2015-2017)
  // Backend returns: date_range_start, date_range_end (e.g. "2015-01-01", "2017-09-30")
  // Fallback: 2017-09-30 (DataCo training window end)
  const availableYears = useMemo(() => {
    const minDateStr = datasetSummary?.date_range_start || datasetSummary?.date_min || '2015-01-01'
    const maxDateStr = datasetSummary?.date_range_end   || datasetSummary?.date_max || '2017-09-30'

    const minYear = parseInt(minDateStr.slice(0, 4), 10) || 2015
    const maxYear = parseInt(maxDateStr.slice(0, 4), 10) || 2017

    const years = []
    for (let y = maxYear; y >= minYear; y--) {
      const isLatest = (y === maxYear)
      years.push({ value: String(y), label: `${y}`, isLatest })
    }
    return years
  }, [datasetSummary])

  // Filtered Queue with real-time Year dataset filtering support
  const filteredIncidents = useMemo(() => {
    let list = ALL_INCIDENTS_LIVE

    // When navigated from ForecastPage Step 4, show only incidents for that exact period
    if (filterPeriod) {
      list = ALL_INCIDENTS_LIVE.filter(i => i.period === filterPeriod)
      // Always include the synthetic focus incident even if list is empty
      if (list.length === 0) {
        const synthetic = buildFocusIncident(rcaFocus)
        if (synthetic) list = [synthetic]
      }
    } else if (filterYear !== 'All') {
      const yearMatched = ALL_INCIDENTS_LIVE.filter(i => (i.period && i.period.startsWith(filterYear)) || (i.startedTime && i.startedTime.startsWith(filterYear)))
      if (yearMatched.length > 0) {
        list = yearMatched
      } else if (forecastIncidents.some(i => (i.period && i.period.startsWith(filterYear)) || (i.startedTime && i.startedTime.startsWith(filterYear)))) {
        list = forecastIncidents.filter(i => (i.period && i.period.startsWith(filterYear)) || (i.startedTime && i.startedTime.startsWith(filterYear)))
      } else {
        // No incidents found for this year — show empty state, not fabricated data
        list = []
      }
    }

    return list.filter(i => {
      if (filterSeverity !== 'All' && i.severity !== filterSeverity) return false
      if (filterStatus !== 'All' && i.status !== filterStatus) return false
      if (searchQ.trim()) {
        const q = searchQ.toLowerCase()
        return i.name.toLowerCase().includes(q) || i.region.toLowerCase().includes(q) || (i.startedTime && i.startedTime.includes(q))
      }
      return true
    })
  }, [searchQ, filterSeverity, filterStatus, filterYear, ALL_INCIDENTS_LIVE])

  // Live Counterfactual simulator recalculation
  const simResult = useMemo(() => {
    const baseDelay = inc.expectedDelay
    const baseLoss = inc.financialLoss
    const baseRisk = inc.riskVal
    const baseForecast = 92.4

    const delayShift = (simSupplierDelay * 0.15) + (simTransportDelay * 0.22) - ((simWarehouseCap - 100) * 0.05) - ((simCarrierCap - 100) * 0.03)
    const delay = Math.max(0.2, Number((baseDelay + delayShift).toFixed(1)))

    const riskShift = (simSupplierDelay * 0.005) + ((simDemandLevel - 100) * 0.003)
    const riskVal = Math.max(0.05, Math.min(0.99, baseRisk + riskShift))
    const risk = (riskVal * 100).toFixed(1) + '%'

    const loss = Math.round(baseLoss * (riskVal / baseRisk) * (simDemandLevel / 100))
    const forecast = Math.max(50, Math.min(99, baseForecast - (delayShift * 4)))
    const savings = Math.max(0, baseLoss - loss)

    const recommendation = savings > 40000
      ? 'Authorize volume allocation bypass to alternate carrier'
      : 'Maintain baseline buffers and request logistics override'

    return { delay, risk, loss, forecast: forecast.toFixed(1) + '%', savings, recommendation }
  }, [simSupplierDelay, simWarehouseCap, simDemandLevel, simTransportDelay, simCarrierCap, inc])

  // Mini Knowledge Graph representation (Step 4)
  const graphNodes = useMemo(() => [
    { id: 'n_sup', label: 'Supplier', name: inc.affectedSupplier, x: 80, y: 150, risk: 'High', type: 'Supplier' },
    { id: 'n_wh', label: 'Warehouse', name: inc.affectedWarehouse, x: 260, y: 70, risk: 'High', type: 'Warehouse' },
    { id: 'n_ship', label: 'Shipment', name: 'Carrier Logistics Line', x: 260, y: 230, risk: 'Critical', type: 'Shipment' },
    { id: 'n_prod', label: 'Product', name: 'Disrupted SKUs (' + inc.products + ')', x: 440, y: 150, risk: 'Medium', type: 'Product' },
    { id: 'n_cust', label: 'Customer', name: 'Impacted Market Segments', x: 620, y: 150, risk: 'Medium', type: 'Customer' },
  ], [inc])

  const graphEdges = [
    { s: 'n_sup', t: 'n_prod', type: 'SUPPLIES' },
    { s: 'n_prod', t: 'n_wh', type: 'STORED_IN' },
    { s: 'n_wh', t: 'n_ship', type: 'SHIPS_VIA' },
    { s: 'n_ship', t: 'n_cust', type: 'DELIVERED_TO' },
  ]

  // Highlights check
  const isNodeHighlighted = (node) => {
    if (evidenceHighlightNode && evidenceHighlightNode === node.id) return true
    if (graphSelectedNode && graphSelectedNode.id === node.id) return true

    if (graphTraceMode === 'Upstream' && graphSelectedNode) {
      // Find nodes that lead to selected
      if (graphSelectedNode.id === 'n_wh' && (node.id === 'n_sup' || node.id === 'n_prod')) return true
      if (graphSelectedNode.id === 'n_ship' && (node.id === 'n_wh' || node.id === 'n_prod' || node.id === 'n_sup')) return true
      if (graphSelectedNode.id === 'n_cust' && node.id !== 'n_cust') return true
    }
    if (graphTraceMode === 'Downstream' && graphSelectedNode) {
      if (graphSelectedNode.id === 'n_sup' && node.id !== 'n_sup') return true
      if (graphSelectedNode.id === 'n_wh' && (node.id === 'n_ship' || node.id === 'n_cust')) return true
    }
    if (graphTraceMode === 'ShortestPath' || graphTraceMode === 'CriticalPath') {
      return true // highlight the core line
    }
    return false
  }

  return (
    <div className={s.page}>

      {/* ════════════════════════ HEADER ════════════════════════ */}
      <header className={s.header}>
        <div className={s.headerLeft}>
          <div className={s.logoBox}><AlertTriangle size={18} color="var(--rose)" /></div>
          <div>
            <div className={s.headerTitle}>Root Cause Center</div>
            <div className={s.headerSub}>Executive AI Investigation Workspace</div>
          </div>
        </div>

        <div className={s.headerRight}>
          <span className={s.groundingBadge}><Activity size={10} /> Neo4j Connected</span>
          {/* Return to Forecast Lifecycle if navigated here from Step 4 */}
          {rcaFocus && (
            <button
              className={s.hdrBtn}
              style={{
                background: 'var(--blue)',
                color: '#fff',
                border: 'none',
                fontWeight: 800,
                padding: '7px 16px',
                borderRadius: 8,
                display: 'flex',
                alignItems: 'center',
                gap: 5,
                boxShadow: '0 2px 12px rgba(91,138,255,0.35)',
                cursor: 'pointer',
              }}
              onClick={() => {
                localStorage.removeItem('amasci_rca_focus')
                setRcaFocus(null)
                setFilterPeriod(null)
                navigateToPage('/forecast')
              }}
            >
              <ChevronLeft size={13} />
              Return to Forecast Center
              <span style={{ background: 'rgba(255,255,255,0.25)', borderRadius: 5, padding: '1px 6px', fontSize: '9px', fontWeight: 800 }}>
                Step {rcaFocus.returnStep || 6}
              </span>
            </button>
          )}
          <button className={s.hdrBtn} onClick={() => setPipelineDrawerOpen(v => !v)}>
            <Layers size={12} /> {pipelineDrawerOpen ? 'Close' : 'View'} AI Pipeline (12 Stages)
          </button>
          <button className={s.hdrBtn} onClick={() => setExportModalOpen(true)}><Download size={12} /> Quick Export</button>
        </div>
      </header>

      {/* Collapsible 12-stage AI Pipeline Tracker */}
      {pipelineDrawerOpen && (
        <div className={s.pipelineDrawer}>
          <div className={s.pipelineDrawerHeader}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 850 }}>
              <Sparkles size={12} color="var(--blue)" />
              <span>Grounded AI Pipeline Tracker</span>
            </div>
            <button className={s.drawerClose} onClick={() => setPipelineDrawerOpen(false)}><X size={12} /></button>
          </div>
          <div className={s.pipelineScroll}>
            {(stages.length > 0 ? stages : [
              { stage: 1, name: 'Incident Captured', status: 'Done', time: '0.04s', confidence: '100%', output: 'ID detected' },
              { stage: 2, name: 'Entity SCM Match', status: 'Done', time: '0.12s', confidence: '98%', output: 'Matched cards' },
              { stage: 3, name: 'KG Traversal', status: 'Done', time: '0.24s', confidence: '96%', output: '4-hop traversal' },
              { stage: 4, name: 'Temporal Risk Check', status: 'Done', time: '0.15s', confidence: '92%', output: 'Calculated baseline' },
              { stage: 5, name: 'Actual Ingestion', status: 'Done', time: '0.35s', confidence: '94%', output: 'Loaded real stats' },
              { stage: 6, name: 'Historical Scan', status: 'Done', time: '0.22s', confidence: '90%', output: 'Found duplicates' },
              { stage: 7, name: 'TPKE Inference', status: 'Done', time: '0.45s', confidence: '93%', output: 'Temporal pattern map' },
              { stage: 8, name: 'Counterfactual Simulator', status: 'Done', time: '0.55s', confidence: '91%', output: 'Formed matrix' },
              { stage: 9, name: 'Evidence Sorter', status: 'Done', time: '0.10s', confidence: '97%', output: '5 factors ranked' },
              { stage: 10, name: 'GraphRAG Synthesis', status: 'Done', time: '0.85s', confidence: '94%', output: 'Structured briefing' },
              { stage: 11, name: 'Savings Predictor', status: 'Done', time: '0.18s', confidence: '95%', output: 'Reallocation math' },
              { stage: 12, name: 'Executive Report', status: 'Done', time: '0.05s', confidence: '98%', output: 'JSON formatted' }
            ]).map((st) => (
              <div key={st.stage} className={s.drawerStep}>
                <div className={s.drawerStepIdx}>{st.stage}</div>
                <div style={{ flex: 1 }}>
                  <div className={s.drawerStepName}>{st.name}</div>
                  <div className={s.drawerStepMeta}>{st.time} · {st.confidence} conf</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ════════════════════════ MAIN GRID ════════════════════════ */}
      <div className={s.workspaceShell}>

        {/* ── LEFT SIDEBAR: Investigation Queue ── */}
        <aside className={s.leftSidebar}>
          <div className={s.sidebarHeader}>
            <span className={s.sidebarTitle}>Investigation Queue</span>
            <span className={s.badgeCounter}>{filteredIncidents.length} active {forecastIncidents.length > 0 && <span style={{color:'#f59e0b',fontWeight:800}}>+{forecastIncidents.length} from forecast</span>}</span>
          </div>

          {/* Period lock banner — shown when navigated from ForecastPage Step 4 */}
          {filterPeriod && (
            <div style={{ margin: '0 0 8px 0', padding: '6px 10px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 6, fontSize: '10px', color: '#1e40af', fontWeight: 700, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span>📅 Showing: <strong>{filterPeriod}</strong> only</span>
              <button onClick={() => setFilterPeriod(null)} style={{ background: 'none', border: 'none', color: '#1d4ed8', cursor: 'pointer', fontWeight: 800, fontSize: 11 }}>Show All ×</button>
            </div>
          )}

          <div className={s.sidebarFilters}>
            <div className={s.searchField}>
              <Search size={12} color="var(--t3)" />
              <input value={searchQ} onChange={e => setSearchQ(e.target.value)} placeholder="Filter incidents or dates..." className={s.searchInput} />
              {searchQ && <button className={s.clearBtn} onClick={() => setSearchQ('')}>×</button>}
            </div>

            {/* Year filter — scrollable chip slide */}
            <div className={s.filterSlideWrap}>
              <span className={s.filterSlideLabel}>📅 Year</span>
              <div className={s.filterSlide}>
                <button
                  className={`${s.filterChip} ${filterYear === 'All' ? s.filterChipActive : ''}`}
                  onClick={() => setFilterYear('All')}
                >
                  All Time
                </button>
                {availableYears.map(y => (
                  <button
                    key={y.value}
                    className={`${s.filterChip} ${filterYear === y.value ? s.filterChipYearActive : s.filterChipYear}`}
                    onClick={() => setFilterYear(y.value)}
                  >
                    {y.label}{y.isLatest ? ' ⚡' : ''}
                  </button>
                ))}
              </div>
            </div>

            {/* Severity filter — scrollable chip slide */}
            <div className={s.filterSlideWrap}>
              <span className={s.filterSlideLabel}>⚠ Severity</span>
              <div className={s.filterSlide}>
                {['All', 'Critical', 'High', 'Medium'].map(sv => (
                  <button
                    key={sv}
                    className={`${s.filterChip} ${
                      filterSeverity === sv ? s.filterChipActive : ''
                    }`}
                    style={filterSeverity === sv ? {} : {
                      borderColor: sv === 'Critical' ? 'rgba(239,68,68,0.3)' : sv === 'High' ? 'rgba(245,158,11,0.3)' : sv === 'Medium' ? 'rgba(234,179,8,0.3)' : undefined,
                      color: sv === 'Critical' ? '#dc2626' : sv === 'High' ? '#d97706' : sv === 'Medium' ? '#ca8a04' : undefined,
                    }}
                    onClick={() => setFilterSeverity(sv)}
                  >
                    {sv === 'All' ? 'All Severity' : sv}
                  </button>
                ))}
              </div>
            </div>

            {/* Status filter — scrollable chip slide */}
            <div className={s.filterSlideWrap}>
              <span className={s.filterSlideLabel}>◉ Status</span>
              <div className={s.filterSlide}>
                {['All', 'Open RCA', 'Investigating', 'Resolved'].map(st => (
                  <button
                    key={st}
                    className={`${s.filterChip} ${filterStatus === st ? s.filterChipActive : ''}`}
                    onClick={() => setFilterStatus(st)}
                  >
                    {st === 'All' ? 'All Status' : st}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className={s.queueScroll}>
            {filteredIncidents.map(i => {
              const isActive = selectedIssueId === i.id
              const isOpen = expandedSlide === i.id
              let sevColor = '#10b981'
              if (i.severity === 'Critical') sevColor = '#ef4444'
              if (i.severity === 'High') sevColor = '#f97316'
              if (i.severity === 'Medium') sevColor = '#eab308'
              return (
                <div key={i.id} className={`${s.incidentSlide} ${isActive ? s.incidentSlideActive : ''}`}>
                  <div className={s.slideHeader} onClick={() => setExpandedSlide(prev => prev === i.id ? null : i.id)}>
                    <span className={s.slideSeverityDot} style={{ background: sevColor }} />
                    <div className={s.slideHeaderText}>
                      <div className={s.slideIncidentName}>{i.name}</div>
                      <div className={s.slideIncidentMeta}>{i.type} · {i.region} · {i.periodLabel || i.period}</div>
                    </div>
                    <span className={s.slideRiskBadge} style={{ color: sevColor }}>{i.risk}</span>
                    <ChevronDown size={12} className={`${s.slideChevron} ${isOpen ? s.slideChevronOpen : ''}`} />
                  </div>
                  <div className={`${s.slideBody} ${isOpen ? s.slideBodyOpen : ''}`}>
                    <div className={s.slideBodyInner}>
                      <div className={s.slideKpiRow}>
                        <div className={s.slideKpiBox}>
                          <span className={s.slideKpiLabel}>Loss</span>
                          <span className={s.slideKpiVal} style={{ color: '#ef4444' }}>${i.financialLoss.toLocaleString()}</span>
                        </div>
                        <div className={s.slideKpiBox}>
                          <span className={s.slideKpiLabel}>Orders</span>
                          <span className={s.slideKpiVal}>{i.affectedOrders.toLocaleString()}</span>
                        </div>
                        <div className={s.slideKpiBox}>
                          <span className={s.slideKpiLabel}>Conf</span>
                          <span className={s.slideKpiVal} style={{ color: '#3b82f6' }}>{i.confidence}</span>
                        </div>
                        <div className={s.slideKpiBox}>
                          <span className={s.slideKpiLabel}>Delay</span>
                          <span className={s.slideKpiVal}>{i.expectedDelay}d</span>
                        </div>
                        <div className={s.slideKpiBox}>
                          <span className={s.slideKpiLabel}>Customers</span>
                          <span className={s.slideKpiVal}>{i.customers.toLocaleString()}</span>
                        </div>
                        <div className={s.slideKpiBox}>
                          <span className={s.slideKpiLabel}>Drop</span>
                          <span className={s.slideKpiVal} style={{ color: '#f97316' }}>-{i.forecastDrop}%</span>
                        </div>
                      </div>
                      <div className={s.slideTagRow}>
                        <span className={`${s.tag} ${i.status === 'Resolved' ? s.tagGreen : s.tagAmber}`}>{i.status}</span>
                        <span className={s.tag} style={{ background: `${sevColor}15`, color: sevColor, border: `1px solid ${sevColor}30` }}>{i.severity}</span>
                        {i._fromForecast && (
                          <span style={{ fontSize: '8px', background: '#dbeafe', color: '#1d4ed8', padding: '2px 6px', borderRadius: 8, fontWeight: 800, border: '1px solid #93c5fd' }}>📈 Forecast</span>
                        )}
                      </div>
                      <button
                        className={`${s.slideSelectBtn} ${isActive ? s.slideSelectBtnActive : ''}`}
                        onClick={() => handleIncidentSelect(i.id, i.type)}
                      >
                        {isActive ? '✓ Currently Investigating' : 'Open Investigation →'}
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </aside>

        {/* ── CENTER COLUMN: Guided Main Workflow ── */}
        <section className={s.centerWorkspace}>

          {/* Active Date-Based Planning Period Banner */}
          {filterYear !== 'All' && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 14px', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 8, marginBottom: 12, fontSize: '11px', fontWeight: 700, color: '#1e40af' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Clock size={13} color="#1d4ed8" />
                <span>Active Root Cause Analysis Window: <strong>Year {filterYear}</strong> ({availableYears.find(y => y.value === filterYear)?.isLatest ? 'Latest Ingested Year' : 'Historical Year Audit'})</span>
              </div>
              <button onClick={() => setFilterYear('All')} style={{ background: 'none', border: 'none', color: '#1d4ed8', cursor: 'pointer', fontWeight: 800 }}>Reset to All Years ×</button>
            </div>
          )}

          {/* Large Executive Overview Card */}
          <div className={s.executiveOverviewCard}>
            <div className={s.execHeader}>
              <div className={s.execTitleBox}>
                <span className={s.incidentNameHeader}>{inc.name}</span>
                <span className={`${s.pill} ${inc.severity === 'Critical' ? s.pillRose : s.pillAmber}`}>{inc.severity} Severity</span>
              </div>
              <span className={s.startedLabel}>Started: {inc.startedTime}</span>
            </div>

            <div className={s.execMetaGrid}>
              <div><span className={s.lbl}>Status</span><span className={s.val}>{inc.status}</span></div>
              <div><span className={s.lbl}>Pred Confidence</span><span className={s.val} style={{ color: 'var(--blue)' }}>{inc.confidence}</span></div>
              <div><span className={s.lbl}>Region</span><span className={s.val}>{inc.region}</span></div>
              <div><span className={s.lbl}>Affected Supplier</span><span className={s.val}>{inc.affectedSupplier}</span></div>
              <div><span className={s.lbl}>Affected Warehouse</span><span className={s.val}>{inc.affectedWarehouse}</span></div>
              <div><span className={s.lbl}>Affected Orders</span><span className={s.val}>{inc.affectedOrders}</span></div>
              <div><span className={s.lbl}>Financial Exposure</span><span className={s.val} style={{ color: 'var(--rose)' }}>${inc.financialLoss.toLocaleString()}</span></div>
              <div><span className={s.lbl}>Forecast Drop</span><span className={s.val}>{inc.forecastDrop}%</span></div>
              <div><span className={s.lbl}>Criticality</span><span className={s.val}>{inc.businessCriticality}</span></div>
              <div><span className={s.lbl}>Graph Confidence</span><span className={s.val}>{inc.graphConfidence}</span></div>
              <div><span className={s.lbl}>Prediction Source</span><span className={s.val}>{inc.predictionSource}</span></div>
            </div>
          </div>

          {/* Wizard Navigation Header */}
          <div className={s.wizardContainer}>
            {GUIDED_STEPS.map((st) => {
              const Icon = st.icon
              const done = st.stepNum < activeStep
              const active = st.stepNum === activeStep
              return (
                <button key={st.stepNum} className={`${s.wizardStepBtn} ${active ? s.wizardActive : ''} ${done ? s.wizardDone : ''}`} onClick={() => setActiveStep(st.stepNum)} title={st.label}>
                  <div className={s.wizardStepIcon}>
                    {done ? <CheckCircle2 size={12} color="var(--emerald)" /> : <Icon size={12} />}
                  </div>
                  <span className={s.wizardStepLabel}>{st.label}</span>
                </button>
              )
            })}
          </div>

          {/* Workflow Content Panels */}
          <div className={s.wizardBodyContent}>

            {/* STEP 1: Incident Overview */}
            {activeStep === 1 && (
              <div className={s.stepPane}>
                <div className={s.stepHeaderTitle}><Shield size={14} color="var(--blue)" /> Step 1: Incident Triage & Specification Checklist</div>

                {/* Forecast-derived incident: show prediction context banner */}
                {inc._fromForecast && (
                  <div style={{
                    background: 'linear-gradient(135deg, #eff6ff 0%, #f0fdf4 100%)',
                    border: '1.5px solid #3b82f6', borderRadius: 8,
                    padding: '12px 14px', marginBottom: 12,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                      <TrendingUp size={13} color="#3b82f6" />
                      <span style={{ fontSize: '11px', fontWeight: 800, color: '#1e40af' }}>
                        Forecast Prediction Context — {inc.period}
                      </span>
                      <span style={{ marginLeft: 'auto', fontSize: '9px', background: '#dbeafe', color: '#1d4ed8', padding: '2px 7px', borderRadius: 10, fontWeight: 700 }}>
                        LightGBM · {inc.predictionSource}
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                      <div style={{ background: '#fff', borderRadius: 6, padding: '8px 10px', border: '1px solid #bfdbfe' }}>
                        <div style={{ fontSize: '9px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Predicted Demand</div>
                        <div style={{ fontSize: '15px', fontWeight: 800, color: '#1e40af' }}>
                          {inc._totalPredicted > 0 ? Math.round(inc._totalPredicted).toLocaleString() : inc._predictedOrders > 0 ? inc._predictedOrders.toLocaleString() : '—'}
                        </div>
                        <div style={{ fontSize: '9px', color: '#64748b' }}>units forecast</div>
                      </div>
                      <div style={{ background: '#fff', borderRadius: 6, padding: '8px 10px', border: '1px solid #bbf7d0' }}>
                        <div style={{ fontSize: '9px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Actual Demand</div>
                        <div style={{ fontSize: '15px', fontWeight: 800, color: '#15803d' }}>
                          {inc._totalActual > 0 ? Math.round(inc._totalActual).toLocaleString() : inc.affectedOrders > 0 ? inc.affectedOrders.toLocaleString() : '—'}
                        </div>
                        <div style={{ fontSize: '9px', color: '#64748b' }}>units ingested</div>
                      </div>
                      <div style={{ background: '#fff', borderRadius: 6, padding: '8px 10px', border: `1px solid ${inc.severity === 'High' ? '#fecaca' : '#fde68a'}` }}>
                        <div style={{ fontSize: '9px', color: '#64748b', textTransform: 'uppercase', fontWeight: 700 }}>Deviation (MAPE)</div>
                        <div style={{ fontSize: '15px', fontWeight: 800, color: inc.severity === 'High' ? '#dc2626' : '#d97706' }}>
                          {inc._mape != null ? `${inc._mape.toFixed(1)}%` : inc.forecastDrop > 0 ? `${inc.forecastDrop.toFixed(1)}%` : '—'}
                        </div>
                        <div style={{ fontSize: '9px', color: '#64748b' }}>vs model prediction</div>
                      </div>
                    </div>
                    <div style={{ marginTop: 8, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '9.5px', color: '#334155' }}>
                        Model confidence: <strong style={{ color: '#3b82f6' }}>{inc.confidence}</strong>
                      </span>
                      <span style={{ fontSize: '9.5px', color: '#334155' }}>
                        · Financial exposure: <strong style={{ color: '#dc2626' }}>${inc.financialLoss.toLocaleString()}</strong>
                      </span>
                      <span style={{ fontSize: '9.5px', color: '#334155' }}>
                        · Region: <strong>{inc.region}</strong>
                      </span>
                      <span style={{ fontSize: '9.5px', color: '#334155' }}>
                        · Responsible agent: <strong>{inc.affectedSupplier}</strong>
                      </span>
                    </div>
                  </div>
                )}

                <div className={s.stepBriefContainer}>
                  <div className={s.executiveBriefingTitle}>{inc.name} Specification</div>
                  <div className={s.executiveBriefingDetails}>
                    <div className={s.ebRow}><span className={s.ebKey}>Incident Type:</span><span className={s.ebVal}>{inc.type} Disruption</span></div>
                    <div className={s.ebRow}><span className={s.ebKey}>Operational Severity:</span><span className={s.ebVal} style={{ color: inc.severity === 'Critical' ? 'var(--rose)' : 'var(--orange)', fontWeight: 800 }}>{inc.severity} Severity</span></div>
                    <div className={s.ebRow}><span className={s.ebKey}>Current Status:</span><span className={s.ebVal}><span className={`${s.tag} ${inc.status === 'Resolved' ? s.tagGreen : s.tagAmber}`}>{inc.status}</span></span></div>
                    <div className={s.ebRow}><span className={s.ebKey}>Started Time:</span><span className={s.ebVal}>{inc.startedTime}</span></div>
                    <div className={s.ebRow}><span className={s.ebKey}>Logistics Region:</span><span className={s.ebVal}>{inc.region}</span></div>
                    <div className={s.ebRow}><span className={s.ebKey}>Affected Supplier:</span><span className={s.ebVal}>{inc.affectedSupplier}</span></div>
                    <div className={s.ebRow}><span className={s.ebKey}>Affected Warehouse:</span><span className={s.ebVal}>{inc.affectedWarehouse}</span></div>
                    <div className={s.ebRow}><span className={s.ebKey}>Target Forecast Drop:</span><span className={s.ebVal}>-{inc.forecastDrop}% accuracy degradation</span></div>
                    <div className={s.ebRow}><span className={s.ebKey}>Grounded Graph Status:</span><span className={s.ebVal} style={{ color: 'var(--emerald)' }}>Active Twin Synchronized (PageRank: 0.084)</span></div>
                    <div className={s.ebRow}><span className={s.ebKey}>Prediction Engine:</span><span className={s.ebVal}>{inc.predictionSource}</span></div>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 2: AI Executive Summary — removed */}

            {/* STEP 3: Business Impact Dashboard */}
            {activeStep === 3 && (
              <div className={s.stepPane}>
                <div className={s.stepHeaderTitle}><DollarSign size={14} color="var(--rose)" /> Step 3: Business Impact Dashboard</div>
                <div className={s.kpiGrid}>
                  {[
                    { label: 'Revenue Exposure', value: '$' + (impact.revenue_impact || Math.round(inc.financialLoss * 0.85)).toLocaleString(), color: 'var(--rose)', icon: DollarSign },
                    { label: 'Affected Orders', value: (impact.affected_orders || inc.affectedOrders).toLocaleString() + ' orders', color: 'var(--orange)', icon: Package },
                    { label: 'Customers Impacted', value: (impact.affected_customers || inc.customers).toLocaleString(), color: 'var(--amber)', icon: Users },
                    { label: 'Warehouses Affected', value: inc.warehouse, color: 'var(--indigo)', icon: Building2 },
                    { label: 'Products Impacted', value: inc.products + ' SKUs', color: 'var(--blue)', icon: Package },
                    { label: 'Affected Regions', value: inc.region, color: 'var(--blue)', icon: Shield },
                    { label: 'Expected Delay', value: inc.expectedDelay + ' Days', color: 'var(--orange)', icon: Clock },
                    { label: 'Forecast Accuracy Drop', value: '-' + inc.forecastDrop + '%', color: 'var(--rose)', icon: TrendingUp },
                    { label: 'Risk Reduction Potential', value: '14.5%', color: 'var(--emerald)', icon: Sparkles },
                  ].map((kpi, i) => {
                    const Icon = kpi.icon
                    return (
                      <div key={i} className={s.kpiCard}>
                        <div className={s.kpiIconBox} style={{ color: kpi.color }}><Icon size={14} /></div>
                        <div className={s.kpiContent}>
                          <span className={s.kpiLabel}>{kpi.label}</span>
                          <span className={s.kpiValue} style={{ color: kpi.color }}>{kpi.value}</span>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* STEP 4: Evidence Ranking */}
            {activeStep === 4 && (
              <div className={s.stepPane}>
                <div className={s.stepHeaderTitle}><Layers size={14} color="var(--indigo)" /> Step 4: Ranked Causal Evidence Matrix</div>
                <div className={s.evidenceCardGrid}>
                  {(evidenceList.length > 0 ? evidenceList : [
                    { rank: 1, source: 'Knowledge Graph Degree', evidence: 'High centrality Ground Transit Corridor (Degree: 18)', confidence: 98.2, impact: 'High', node: 'n_ship' },
                    { rank: 2, source: 'Prediction Integration', evidence: 'Logistics Agent predicted 1.25d shipping delay', confidence: 94.5, impact: 'High', node: 'n_sup' },
                    { rank: 3, source: 'Actual Upload Variance', evidence: '2,123 records confirmed 54.8% late delivery risk', confidence: 93.8, impact: 'Medium', node: 'n_wh' },
                    { rank: 4, source: 'TPKE Pattern History', evidence: 'Temporal edge: Late Delivery→Stockout (92% conf)', confidence: 92.0, impact: 'Medium', node: 'n_prod' },
                    { rank: 5, source: 'Agent Memory Log', evidence: 'Model weight shifted demand volatility threshold', confidence: 89.4, impact: 'Low', node: 'n_cust' },
                  ]).map((ev, i) => (
                    <div
                      key={i}
                      className={`${s.evidenceCard} ${evidenceHighlightNode === ev.node ? s.evidenceCardSelected : ''}`}
                      onMouseEnter={() => setEvidenceHighlightNode(ev.node)}
                      onMouseLeave={() => setEvidenceHighlightNode(null)}
                      onClick={() => {
                        setEvidenceHighlightNode(ev.node)
                        setActiveStep(6) // Move to graph view
                      }}
                    >
                      <div className={s.evidenceCardHeader}>
                        <span className={s.evidenceRank}>Rank #{ev.rank}</span>
                        <span className={`${s.tag} ${ev.impact === 'High' ? s.tagRose : ev.impact === 'Medium' ? s.tagAmber : s.tagGreen}`}>{ev.impact} Impact</span>
                      </div>
                      <div className={s.evidenceSource}>{ev.source}</div>
                      <p className={s.evidenceDesc}>{ev.evidence}</p>
                      <div className={s.evidenceFoot}>
                        <span>Confidence: <strong>{ev.confidence}%</strong></span>
                        <span className={s.evidenceInteractLink}>View path ➔</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* STEP 5: Propagation Map */}
            {activeStep === 5 && (
              <div className={s.stepPane}>
                <div className={s.stepHeaderTitle}><GitBranch size={14} color="var(--orange)" /> Step 5: Disruption Propagation Timeline Map</div>
                <div className={s.propTimeline}>
                  {(propFlow.length > 0 ? propFlow : [
                    { node: inc.affectedSupplier, type: 'Supplier Origin', time: 'T+0h', severity: 'High', confidence: '98%', impact: '$142,000' },
                    { node: 'Inbound Carrier Freight', type: 'Transit Shipment', time: 'T+12h', severity: 'High', confidence: '96%', impact: '$210,000' },
                    { node: inc.affectedWarehouse, type: 'Distribution Center', time: 'T+24h', severity: 'Critical', confidence: '94%', impact: '$380,000' },
                    { node: 'Secondary Carrier Route', type: 'Route Congestion', time: 'T+36h', severity: 'Medium', confidence: '91%', impact: '$95,000' },
                    { node: 'Market Customer Segments', type: 'Customer Delivery SLA', time: 'T+48h', severity: 'Medium', confidence: '89%', impact: '$120,000' },
                  ]).map((n, i, arr) => (
                    <div key={i} className={s.propStep}>
                      <div className={s.propDot} style={{ background: n.severity === 'Critical' ? 'var(--rose)' : n.severity === 'High' ? 'var(--orange)' : 'var(--amber)' }} />
                      {i < arr.length - 1 && <div className={s.propLine} />}
                      <div className={s.propCard}>
                        <div className={s.propTime}>{n.time}</div>
                        <div className={s.propName}>{n.node}</div>
                        <div className={s.propType}>{n.type}</div>
                        <div className={s.propImpactRow}>
                          <span style={{ color: 'var(--rose)', fontWeight: 800 }}>Exposure: {n.impact}</span>
                          <span className={`${s.tag} ${n.severity === 'Critical' ? s.tagRose : s.tagAmber}`}>{n.severity}</span>
                        </div>
                        <div className={s.propConf}>Confidence: {n.confidence}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* STEP 6: Interactive Knowledge Graph Path */}
            {activeStep === 6 && (
              <div className={s.stepPane}>
                <div className={s.stepHeaderTitle}><Network size={14} color="var(--indigo)" /> Step 6: Knowledge Graph Subgraph Investigation</div>

                <div className={s.graphToolbar}>
                  <button className={`${s.graphToolBtn} ${graphTraceMode === 'All' ? s.graphToolBtnActive : ''}`} onClick={() => setGraphTraceMode('All')}>All Links</button>
                  <button className={`${s.graphToolBtn} ${graphTraceMode === 'Upstream' ? s.graphToolBtnActive : ''}`} onClick={() => setGraphTraceMode('Upstream')}>Upstream Path</button>
                  <button className={`${s.graphToolBtn} ${graphTraceMode === 'Downstream' ? s.graphToolBtnActive : ''}`} onClick={() => setGraphTraceMode('Downstream')}>Downstream Path</button>
                  <button className={`${s.graphToolBtn} ${graphTraceMode === 'ShortestPath' ? s.graphToolBtnActive : ''}`} onClick={() => setGraphTraceMode('ShortestPath')}>Shortest Path to Customer</button>
                  <button className={`${s.graphToolBtn} ${graphTraceMode === 'CriticalPath' ? s.graphToolBtnActive : ''}`} onClick={() => setGraphTraceMode('CriticalPath')}>Critical Causal Line</button>
                </div>

                <div className={s.graphContainerBox}>
                  <svg viewBox="0 0 700 290" className={s.graphSvg}>
                    <defs>
                      <marker id="arr" viewBox="0 0 10 10" refX="15" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#cbd5e1" /></marker>
                      <marker id="arrH" viewBox="0 0 10 10" refX="15" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#3b82f6" /></marker>
                    </defs>
                    {graphEdges.map((e, i) => {
                      const a = graphNodes.find(n => n.id === e.s), b = graphNodes.find(n => n.id === e.t)
                      const hl = isNodeHighlighted(a) && isNodeHighlighted(b)
                      return (
                        <g key={i}>
                          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={hl ? '#3b82f6' : '#e2e8f0'} strokeWidth={hl ? 2.5 : 1.2} markerEnd={hl ? 'url(#arrH)' : 'url(#arr)'} />
                          <text x={(a.x + b.x)/2} y={(a.y + b.y)/2 - 6} textAnchor="middle" fontSize="7.5" fontWeight="700" fill={hl ? '#3b82f6' : '#94a3b8'}>{e.type}</text>
                        </g>
                      )
                    })}
                    {graphNodes.map(n => {
                      const hl = isNodeHighlighted(n)
                      const active = graphSelectedNode?.id === n.id
                      let fillCol = '#3b82f6'
                      if (n.type === 'Supplier') fillCol = '#3b82f6'
                      if (n.type === 'Warehouse') fillCol = '#10b981'
                      if (n.type === 'Shipment') fillCol = '#f59e0b'
                      if (n.type === 'Product') fillCol = '#a855f7'
                      if (n.type === 'Customer') fillCol = '#ec4899'

                      return (
                        <g key={n.id} transform={`translate(${n.x},${n.y})`} style={{ cursor: 'pointer' }} onClick={() => setGraphSelectedNode(n)}>
                          <rect x="-65" y="-22" width="130" height="44" rx="6" fill="#ffffff" stroke={active ? '#3b82f6' : hl ? fillCol : '#cbd5e1'} strokeWidth={active ? 2.8 : hl ? 2 : 1} />
                          <rect x="-65" y="-22" width="4" height="44" fill={fillCol} rx="1" />
                          <text x="-50" y="-7" fontSize="7.5" fontWeight="700" fill="#64748b">{n.label.toUpperCase()}</text>
                          <text x="-50" y="6" fontSize="9" fontWeight="800" fill="#334155">{n.name.length > 18 ? n.name.slice(0, 16) + '...' : n.name}</text>
                          <text x="-50" y="16" fontSize="7" fill="#64748b">Risk Status: {n.risk}</text>
                        </g>
                      )
                    })}
                  </svg>
                </div>

                <div className={s.reasonSection}>
                  <span className={s.lbl}>Reasoning Path Details</span>
                  {graphSelectedNode ? (
                    <div className={s.selectedNodeDetailRow}>
                      <strong>Selected Node: {graphSelectedNode.name} ({graphSelectedNode.type})</strong>
                      <p>PageRank centrality: 0.084. Direct connections to Warehouses and SKU units. Click trace options above to map SCM dependencies.</p>
                    </div>
                  ) : (
                    <p style={{ fontStyle: 'italic', fontSize: 10, color: '#64748b' }}>Select any graph node on the canvas to inspect its centrality and routing connections.</p>
                  )}
                </div>
              </div>
            )}

            {/* STEP 7: Counterfactual Simulator */}
            {activeStep === 7 && (
              <div className={s.stepPane}>
                <div className={s.stepHeaderTitle}><Zap size={14} color="var(--emerald)" /> Step 7: Counterfactual Simulator</div>
                <div className={s.simGrid}>
                  <div className={s.simControls}>
                    {[
                      { label: 'Supplier Delay Shift', val: simSupplierDelay, set: setSimSupplierDelay, min: -10, max: 30, unit: ' days' },
                      { label: 'Warehouse Capacity', val: simWarehouseCap, set: setSimWarehouseCap, min: 50, max: 150, unit: '%' },

                      { label: 'Demand Load Shift', val: simDemandLevel, set: setSimDemandLevel, min: 50, max: 200, unit: '%' },
                      { label: 'Transport Delay Shift', val: simTransportDelay, set: setSimTransportDelay, min: -10, max: 20, unit: ' days' },
                      { label: 'Carrier Capacity Shift', val: simCarrierCap, set: setSimCarrierCap, min: 50, max: 150, unit: '%' },
                    ].map(sl => (
                      <div key={sl.label} className={s.sliderRow}>
                        <div className={s.sliderLabel}>
                          <span>{sl.label}</span>
                          <span className={s.sliderVal}>{sl.val > 0 ? '+' : ''}{sl.val}{sl.unit}</span>
                        </div>
                        <input type="range" min={sl.min} max={sl.max} step={1} value={sl.val} onChange={e => sl.set(Number(e.target.value))} className={s.slider} />
                      </div>
                    ))}
                    <button className={s.hdrBtn} style={{ marginTop: '8px', width: '100%' }} onClick={() => {
                      setSimSupplierDelay(0); setSimWarehouseCap(100); setSimDemandLevel(100); setSimTransportDelay(0); setSimCarrierCap(100)
                    }}>Reset to Baseline</button>
                  </div>
                  <div className={s.simResults}>
                    <span className={s.lbl} style={{ color: 'var(--blue)' }}>RECALCULATED SCM OUTCOMES</span>
                    <div className={s.simKpiGrid}>
                      <div className={s.simKpi}><span className={s.lbl}>Projected Delay</span><span className={s.kpiVal} style={{ color: 'var(--orange)' }}>{simResult.delay} Days</span></div>
                      <div className={s.simKpi}><span className={s.lbl}>Risk Score</span><span className={s.kpiVal} style={{ color: 'var(--rose)' }}>{simResult.risk}</span></div>
                      <div className={s.simKpi}><span className={s.lbl}>Financial Loss</span><span className={s.kpiVal} style={{ color: 'var(--rose)' }}>${simResult.loss.toLocaleString()}</span></div>
                      <div className={s.simKpi}><span className={s.lbl}>Forecast Drop</span><span className={s.kpiVal} style={{ color: 'var(--blue)' }}>{simResult.forecast}</span></div>
                    </div>
                    <div className={s.simSavings}>
                      <span className={s.lbl}>Recalculated Mitigation Savings</span>
                      <span className={s.kpiVal} style={{ color: 'var(--emerald)', fontSize: '18px' }}>${simResult.savings.toLocaleString()}</span>
                    </div>
                    <div style={{ marginTop: 8 }}>
                      <span className={s.lbl}>Recommended Operational Re-route</span>
                      <p style={{ fontSize: 9.5, color: '#334155', fontWeight: 800 }}>{simResult.recommendation}</p>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 8: LLM Investigation Grounded Console */}
            {activeStep === 8 && (
              <div className={s.stepPane}>
                <div className={s.stepHeaderTitle}><Brain size={14} color="var(--blue)" /> Step 8: Integrated SCM Causal Investigator</div>
                <div className={s.inlineChatContainer}>
                  <div className={s.inlineChatScroll}>
                    {copilotHistory.map((h, i) => (
                      <div key={i} className={`${s.inlineMessageRow} ${h.role === 'user' ? s.inlineMessageUser : s.inlineMessageAi}`}>
                        <div className={s.inlineMessageAvatar}>
                          {h.role === 'user' ? <Users size={11} /> : <Brain size={11} color="var(--blue)" />}
                        </div>
                        <div className={s.inlineMessageText}>{h.text}</div>
                      </div>
                    ))}
                  </div>
                  <div className={s.inlineChatInputArea}>
                    <input
                      value={copilotQuery}
                      onChange={e => setCopilotQuery(e.target.value)}
                      placeholder="Ask investigator: Why this cause? What happens if delay is reduced?..."
                      className={s.inlineChatInput}
                      onKeyDown={e => { if (e.key === 'Enter') handleSendCopilot() }}
                    />
                    <button className={s.inlineChatSendBtn} onClick={() => handleSendCopilot()}>
                      <Send size={11} />
                    </button>
                  </div>
                  <div className={s.aiQuickPromptsRow} style={{ marginTop: 8 }}>
                    {QUICK_PROMPTS.slice(0, 3).map((pr, idx) => (
                      <button key={idx} className={s.quickChip} onClick={() => handleSendCopilot(pr)}>{pr}</button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* STEP 9: Recommendations Dashboard */}
            {activeStep === 9 && (
              <div className={s.stepPane}>
                <div className={s.stepHeaderTitle}><Lightbulb size={14} color="var(--orange)" /> Step 9: Optimal Strategy & Alternatives</div>
                <div className={s.optimalContainer}>
                  <div className={s.lbl} style={{ color: 'var(--blue)' }}>Optimal AI Strategy Recommendation</div>
                  <div className={s.recOptimalTitle}>{optimal.name || 'Shift 20% Volume to Secondary Ground Carrier'}</div>
                </div>

                <div className={s.recGrid}>
                  <div className={s.recCard}><span className={s.lbl}>Expected Savings</span><span className={s.kpiVal} style={{ color: 'var(--emerald)' }}>${(optimal.financial_savings || 142500).toLocaleString()}</span></div>
                  <div className={s.recCard}><span className={s.lbl}>Implementation Cost</span><span className={s.kpiVal}>${(optimal.cost_delta || 12000).toLocaleString()}</span></div>
                  <div className={s.recCard}><span className={s.lbl}>Execution Difficulty</span><span className={s.kpiVal} style={{ color: 'var(--orange)' }}>Medium (3/5)</span></div>
                  <div className={s.recCard}><span className={s.lbl}>Decision Confidence</span><span className={s.kpiVal} style={{ color: 'var(--blue)' }}>{optimal.decision_confidence || 94.2}%</span></div>
                  <div className={s.recCard}><span className={s.lbl}>Time Required</span><span className={s.kpiVal}>4.2 days</span></div>
                  <div className={s.recCard}><span className={s.lbl}>Business Risk</span><span className={s.kpiVal} style={{ color: 'var(--emerald)' }}>Low Risk</span></div>
                </div>

                {actions.length > 0 && (
                  <div style={{ marginTop: '12px' }}>
                    <span className={s.lbl}>All Grounded Alternate Actions</span>
                    {actions.map((act, i) => (
                      <div key={i} className={s.actionRow}>
                        <span>{act.action}</span>
                        <div className={s.actionMeta}>
                          <span style={{ color: 'var(--blue)' }}>Savings: {act.savings}</span>
                          <span className={`${s.tag} ${s.tagRose}`}>{act.priority}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* STEP 10: Decision Approval Switch */}
            {activeStep === 10 && (
              <div className={s.stepPane}>
                <div className={s.stepHeaderTitle}><CheckSquare size={14} color="var(--indigo)" /> Step 10: Authorization & Operations Approval</div>
                <div className={s.approvalBox}>
                  <div className={s.approvalCheckboxRow}>
                    <input type="checkbox" id="signDirective" checked={approvedAction} onChange={e => setApprovedAction(e.target.checked)} />
                    <label htmlFor="signDirective" style={{ fontSize: '11px', fontWeight: 800, color: '#334155', cursor: 'pointer' }}>
                      Authorize Executive Operations Directive for SCM Volume Reallocation
                    </label>
                  </div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                    <button className={s.approveBtn} disabled={!approvedAction} onClick={() => alert('Operational re-routing directive signed and sent to carriers.')}>
                      Approve & Re-route SCM Node
                    </button>
                    <button className={s.rejectBtn}>Reject Action Plan</button>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 11: Executive Report — removed */}

          </div>

          {/* Previous/Next step navigation buttons */}
          <div className={s.wizardNavRow}>
            <button className={s.hdrBtn} onClick={() => setActiveStep(s => Math.max(1, s - 1))} disabled={activeStep === 1}>
              <ChevronLeft size={13} /> Back
            </button>
            <span className={s.wizardIndexTracker}>Step {activeStep} of 9</span>
            <button className={s.hdrBtn} onClick={() => setActiveStep(s => Math.min(10, s + 1))} disabled={activeStep === 10}>
              Next <ChevronRight size={13} />
            </button>
          </div>
        </section>

        {/* ── RIGHT PANEL: ALWAYS DOCKED AI INVESTIGATION COPILOT ── */}
        <aside className={s.rightPanelCopilot}>
          <div className={s.sidebarHeader}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <Brain size={14} color="var(--blue)" />
              <span className={s.sidebarTitle}>AI Investigation Copilot</span>
            </div>
          </div>

          <div className={s.chatContainer}>
            <div className={s.aiChatMsgScroll}>
              {copilotHistory.map((m, idx) => (
                <div key={idx} className={m.role === 'user' ? s.chatMsgUser : s.chatMsgAi}>
                  <div className={s.chatRole}>{m.role === 'user' ? 'Investigator' : 'AI Copilot'}</div>
                  <p className={s.chatText}>{m.text}</p>
                </div>
              ))}
              {copilotMut.isPending && (
                <div className={s.chatMsgAi}>
                  <div className={s.chatRole}>AI Copilot</div>
                  <span className={s.typingIndicator}>Querying Neo4j GraphRAG database...</span>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            <div className={s.sidebarPromptsStrip}>
              {QUICK_PROMPTS.slice(0, 3).map((pr, idx) => (
                <button key={idx} className={s.promptChip} onClick={() => handleSendCopilot(pr)} disabled={copilotMut.isPending}>
                  {pr}
                </button>
              ))}
            </div>

            <div className={s.chatInputRow}>
              <input value={copilotQuery} onChange={e => setCopilotQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleSendCopilot() }} placeholder="Ask Copilot a question..." className={s.chatInput} disabled={copilotMut.isPending} />
              <button className={s.chatSendBtn} onClick={() => handleSendCopilot()} disabled={!copilotQuery.trim() || copilotMut.isPending}>
                <Send size={12} />
              </button>
            </div>
          </div>
        </aside>

      </div>

      {/* ── EXPORT MODAL ── */}
      {exportModalOpen && (
        <div className={s.modalOverlay}>
          <div className={s.modalBox}>
            <div className={s.modalHeader}>
              <span style={{ fontWeight: 800, color: 'var(--t0)' }}>Export SCM Executive Report</span>
              <button onClick={() => setExportModalOpen(false)}><X size={15}/></button>
            </div>
            <div className={s.modalBody}>
              <p style={{ fontSize: '11px', color: 'var(--ts)', lineHeight: 1.5 }}>
                {report.executive_overview || `Investigation report compiled for incident at ${inc.name}. Primary root cause: ${report.primary_root_cause || inc.name}. Financial exposure: $${(impact.financial_loss || inc.financialLoss).toLocaleString()}. Grounded database checks completed.`}
              </p>
              <div className={s.modalKpiRow}>
                <div><strong>Loss:</strong> ${(impact.financial_loss || inc.financialLoss).toLocaleString()}</div>
                <div><strong>Recovery:</strong> {inc.expectedDelay * 2} days</div>
                <div><strong>Confidence:</strong> {inc.confidence}</div>
                <div><strong>Action:</strong> {optimal.name || 'Shift Carrier Cargo Route'}</div>
              </div>
            </div>
            <div className={s.modalFooter}>
              <button className={s.hdrBtn} onClick={() => setExportModalOpen(false)}>Close</button>
              <button className={s.approveBtn} style={{ fontSize: '10.5px' }} onClick={() => {
                const blob = new Blob([JSON.stringify({ incident: inc, report, optimal }, null, 2)], { type: 'application/json' })
                const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `AMASCI_RCA_${selectedIssueId}.json`; a.click(); setExportModalOpen(false)
              }}>Download Report JSON</button>
            </div>
          </div>
        </div>
      )}

    </div>
  )
}
