import axios from 'axios'

const BASE = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'

const http = axios.create({
  baseURL: BASE,
  timeout: 300_000,
  headers: { 'Content-Type': 'application/json' },
})

http.interceptors.response.use(
  r => r,
  err => {
    const detail = err.response?.data?.detail
    let message = err.message || 'Request failed'
    if (typeof detail === 'string') message = detail
    else if (Array.isArray(detail)) message = detail.map(d => d.msg || JSON.stringify(d)).join('; ')
    else if (detail && typeof detail === 'object') message = detail.msg || JSON.stringify(detail)
    return Promise.reject({ message, status: err.response?.status })
  }
)

const multipart = (url, fd) => axios.post(`${BASE}${url}`, fd, {
  headers: { 'Content-Type': 'multipart/form-data' },
  timeout: 300_000,
})

export const api = {
  // System
  health:             () => http.get('/api/v1/health'),
  live:               () => http.get('/api/v1/live'),
  ready:              () => http.get('/api/v1/ready'),

  // Dataset Analytics (real DataCo values, no DB needed)
  getDatasetSummary:    () => http.get('/api/v1/dataset/summary'),
  getDatasetAnalytics:  () => http.get('/api/v1/dataset/analytics'),
  getDatasetCoverage:   () => http.get('/api/v1/dataset/coverage'),
  getNextForecastPeriod:() => http.get('/api/v1/dataset/next-forecast-period'),
  getAvailablePeriods:  () => http.get('/api/v1/dataset/available-periods'),
  getAutoForecast:      () => http.get('/api/v1/dataset/auto-forecast'),
  getErrorDiagnostics:  (period) => http.get('/api/v1/dataset/error-diagnostics', { params: { period_start: period } }),

  // Dashboard
  getDashboard:       () => http.get('/api/v1/dashboard'),
  getKpis:            () => http.get('/api/v1/dashboard/kpis'),
  getForecastDash:    () => http.get('/api/v1/dashboard/forecast'),
  getRiskDash:        () => http.get('/api/v1/dashboard/risk'),
  getGraphDash:       () => http.get('/api/v1/dashboard/graph'),
  getTpkeDash:        () => http.get('/api/v1/dashboard/tpke'),
  getRootcauseDash:   () => http.get('/api/v1/dashboard/rootcause'),
  getTrends:          () => http.get('/api/v1/dashboard/trends'),
  getComparison:      (b) => http.post('/api/v1/dashboard/comparison', b || { comparison_type: 'period' }),
  getExecSummary:     () => http.get('/api/v1/dashboard/executive-summary'),
  exportDashboard:    () => http.get('/api/v1/dashboard/export'),

  // Data / Upload
  // uploadTrain / uploadForecast / processDataset removed — training is init-only
  uploadActual:       (f, period) => { const fd = new FormData(); fd.append('file', f); fd.append('period', period || new Date().toISOString().slice(0,7)); return multipart('/api/v1/business/upload/actual', fd) },
  getDatasetHistory:  () => http.get('/api/v1/data/dataset/history'),
  getDataset:         (id) => http.get(`/api/v1/data/dataset/${id}`),
  getDatasetProfile:  (id) => http.get(`/api/v1/data/dataset/${id}/profile`),

  // ML
  train:              (b) => http.post('/api/v1/ml/train', b),
  trainAll:           () => http.post('/api/v1/ml/train/all'),
  trainUpload:        (f) => { const fd = new FormData(); fd.append('file', f); return multipart('/api/v1/ml/train/upload', fd) },
  predict:            (b) => http.post('/api/v1/ml/predict', b),
  predictDataset:     (b) => http.post('/api/v1/ml/predict/dataset', b),
  forecast:           (b) => http.post('/api/v1/ml/forecast', b),
  getModels:          () => http.get('/api/v1/ml/models'),
  getLatestModels:    () => http.get('/api/v1/ml/models/latest'),
  getTrainingHistory: () => http.get('/api/v1/ml/training-history'),
  getMetrics:         (type) => http.get(`/api/v1/ml/metrics/${type}`),
  getFeatureImportance: (type) => http.get(`/api/v1/ml/feature-importance/${type}`),
  evaluateModel:      (b) => http.post('/api/v1/ml/model/evaluate', b),
  getEvaluationMatrix: () => http.get('/api/v1/ml/evaluation-matrix'),

  // Publication Figures
  getAblationResults:       () => http.get('/api/v1/figures/ablation/results'),
  getTpkeEvolutionTimeline: () => http.get('/api/v1/figures/tpke/evolution-timeline'),
  getGraphStructure:        (limit = 600) => http.get('/api/v1/figures/graph/structure', { params: { limit } }),
  getRocCurves:             () => http.get('/api/v1/figures/models/roc-curves'),
  getWalkForwardHistory:    () => http.get('/api/v1/figures/models/walk-forward-history'),
  getMetricsHistory:        () => http.get('/api/v1/figures/models/metrics-history'),
  getDatasetOverview:       () => http.get('/api/v1/figures/dataset/overview'),

  // Neo4j Explorer
  getNeo4jOverview:         () => http.get('/api/v1/neo4j/overview'),
  getNeo4jNodes:            (label, params) => http.get(`/api/v1/neo4j/nodes/${label}`, { params }),
  getNeo4jRelationships:    (nodeId) => http.get(`/api/v1/neo4j/node/${nodeId}/relationships`),
  searchNeo4j:              (q, label) => http.get('/api/v1/neo4j/search', { params: { q, label } }),
  getNeo4jSubgraph:         (label, limit) => http.get('/api/v1/neo4j/subgraph', { params: { label, limit } }),

  // Knowledge Graph
  buildGraph:         () => http.post('/api/v1/graph/build'),
  rebuildGraph:       () => http.post('/api/v1/graph/rebuild'),
  getGraphStats:      () => http.get('/api/v1/graph/statistics'),
  getGraphNodes:      (p) => http.get('/api/v1/graph/nodes', { params: p }),
  getGraphEntity:     (id) => http.get(`/api/v1/graph/entity/${id}`),
  getSubgraph:        (p) => http.get('/api/v1/graph/subgraph', { params: p }),
  getRelationships:   () => http.get('/api/v1/graph/relationships'),
  getShortestPath:    (p) => http.get('/api/v1/graph/shortest-path', { params: p }),
  getCentrality:      (label) => http.get(`/api/v1/graph/centrality/${label}`),
  getGraphSchema:     () => http.get('/api/v1/graph/schema/info'),
  initGraphSchema:    () => http.post('/api/v1/graph/schema/initialize'),
  updateGraph:        (b) => http.post('/api/v1/graph/update', b),
  validateGraph:      () => http.get('/api/v1/graph/validate'),
  exportGraph:        () => http.post('/api/v1/graph/export'),
  importGraph:        (b) => http.post('/api/v1/graph/import', b),
  getGraphVersions:   () => http.get('/api/v1/graph/versions'),
  getActiveVersion:   () => http.get('/api/v1/graph/versions/active'),
  rollbackVersion:    (b) => http.post('/api/v1/graph/versions/rollback', b),

  // GraphRAG
  queryGraphRAG:      (b) => http.post('/api/v1/graphrag/query', b),
  getGraphRAGHistory: () => http.get('/api/v1/graphrag/history'),
  getGraphRAGStats:   () => http.get('/api/v1/graphrag/statistics'),
  getGraphRAGContext: (b) => http.post('/api/v1/graphrag/context', b),
  getGraphRAGSubgraph:(b) => http.post('/api/v1/graphrag/subgraph', b),
  getRootCauseRAG:    (b) => http.post('/api/v1/graphrag/root-cause', b),
  getDependencies:    (b) => http.post('/api/v1/graphrag/dependencies', b),
  getGraphRAGCache:   () => http.get('/api/v1/graphrag/cache'),
  clearGraphRAGCache: () => http.delete('/api/v1/graphrag/cache'),

  // RCA
  analyzeRCA:         (b) => http.post('/api/v1/rca/analyze', b),
  getRCAHistory:      () => http.get('/api/v1/rca/history'),
  getRCALatest:       () => http.get('/api/v1/rca/latest'),
  getRCAPath:         (b) => http.post('/api/v1/rca/path', b),
  getRCAStats:        () => http.get('/api/v1/rca/statistics'),
  getRCASubgraph:     (b) => http.post('/api/v1/rca/subgraph', b),
  getRCAReport:       (id) => http.get(`/api/v1/rca/report/${id}`),
  // TPKE
  getTpkeStatus:      () => http.get('/api/v1/tpke/status'),
  getTpkeEdges:       () => http.get('/api/v1/tpke/edges'),
  getTpkeSummary:     () => http.get('/api/v1/tpke/summary'),
  getTpkeHistory:     () => http.get('/api/v1/tpke/history'),
  evolveTpke:         (b) => http.post('/api/v1/tpke/evolve', b),
  decayTpke:          (b) => http.post('/api/v1/tpke/decay', b),

  // Admin / Initialization
  getInitStatus:      () => http.get('/api/v1/admin/initialization/status'),
  initialize:         (b) => http.post('/api/v1/admin/initialization/initialize', b),
  retrain:            (b) => http.post('/api/v1/admin/initialization/retrain', b),
  getInitHistory:     () => http.get('/api/v1/admin/initialization/history'),

  // Business
  getBusinessDashboard: () => http.get('/api/v1/business/dashboard'),
  getBusinessSystem:    () => http.get('/api/v1/business/system'),
  getBusinessForecast:  () => http.get('/api/v1/business/forecast'),
  getBusinessGraph:     () => http.get('/api/v1/business/graph'),
  getBusinessAnalytics: () => http.get('/api/v1/business/analytics'),
  getBusinessIntel:     () => http.get('/api/v1/business/intelligence'),
  getBusinessIncident:  () => http.get('/api/v1/business/incident'),
  getBusinessAlerts:    () => http.get('/api/v1/business/alerts'),
  dismissBusinessAlert: (id) => http.post(`/api/v1/business/alerts/${id}/dismiss`),
  uploadBusinessMonthly:(f, period) => { const fd = new FormData(); fd.append('file', f); fd.append('period', period || new Date().toISOString().slice(0,7)); return multipart('/api/v1/business/upload/monthly', fd) },
  uploadBusinessActual: (f, period) => { const fd = new FormData(); fd.append('file', f); fd.append('period', period || new Date().toISOString().slice(0,7)); return multipart('/api/v1/business/upload/actual', fd) },

  // Live Operations Enterprise Dashboard
  getLiveOpsEntities:        (params) => http.get('/api/v1/business/live-ops/entities', { params }),
  getLiveOpsEntityAnalytics: (params) => http.get('/api/v1/business/live-ops/entity-analytics', { params }),
  getLiveOpsRelationships:   (entity_id) => http.get('/api/v1/business/live-ops/relationships', { params: { entity_id } }),

  // Holdout / Evaluation
  getCycleHistory:      () => http.get('/api/v1/business/cycle-history'),
  getDataSourceMode:    () => http.get('/api/v1/business/data-source-mode'),

  // Cycle state machine (backend-authoritative lifecycle)
  getCycleState:        () => http.get('/api/v1/cycle/state'),
  getCyclePreflight:    () => http.get('/api/v1/cycle/preflight'),
  issueForecast:        (period) => http.post(`/api/v1/cycle/${period}/forecast`),
  resetCycle:           () => http.post('/api/v1/cycle/reset?confirm=true'),

  cycle: {
    state:       ()            => http.get('/api/v1/cycle/state'),
    forecast:    (p)           => http.post(`/api/v1/cycle/${p}/forecast`),
    getForecast: (p)           => http.get(`/api/v1/cycle/${p}/forecast`),
    actuals:     (p, file)     => { const fd = new FormData(); fd.append('file', file); return multipart(`/api/v1/cycle/${p}/actuals`, fd) },
    evaluate:    (p)           => http.post(`/api/v1/cycle/${p}/evaluate`),
    getEvaluation:(p)           => http.get(`/api/v1/cycle/${p}/evaluation`),
    graphUpdate: (p)           => http.post(`/api/v1/cycle/${p}/graph-update`),
    rca:         (p)           => http.post(`/api/v1/cycle/${p}/rca`),
    getRca:      (p)           => http.get(`/api/v1/cycle/${p}/rca`),
    tpke:        (p)           => http.post(`/api/v1/cycle/${p}/tpke`),
    getTpke:     (p)           => http.get(`/api/v1/cycle/${p}/tpke`),
    learn:       (p)           => http.post(`/api/v1/cycle/${p}/learn`),
    close:       (p)           => http.post(`/api/v1/cycle/${p}/close`),
    reset:       ()            => http.post('/api/v1/cycle/reset?confirm=true'),
  },

  // Enterprise AI Supply Chain Investigator
  investigateIncident:    (b) => http.post('/api/v1/rca/investigation/analyze-incident', b),
  simulateCounterfactual: (b) => http.post('/api/v1/rca/investigation/simulate-counterfactual', b),
  getInvestigationHistory: () => http.get('/api/v1/rca/investigation/history'),

  // Enterprise AI Investigation Copilot
  queryCopilot:           (b) => http.post('/api/v1/graphrag/copilot/query', b),

  // Phase 2 — Supply Chain Manager
  p2Dashboard:     () => http.get('/api/v2/manager/dashboard'),
  p2Predictions:   () => http.get('/api/v2/manager/predictions'),
  p2MonthlyContext: () => http.get('/api/v2/manager/monthly-context'),
  p2Comparison:    (period) => http.get('/api/v2/manager/comparison', { params: period ? { period } : {} }),
  p2ProcessingStatus: () => http.get('/api/v2/manager/processing-status'),
  p2RootCause:     (period) => http.get('/api/v2/manager/root-cause', { params: period ? { period } : {} }),
  p2UploadActuals: (file, period) => {
    const fd = new FormData()
    fd.append('file', file)
    fd.append('period', period)
    return http.post('/api/v2/manager/upload-actuals', fd, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 300_000,
    })
  },
}

// WebSocket: mounted at /api/v1/ws
const WS_BASE = BASE.replace(/^http/, 'ws').replace(/\/api\/v1$/, '')
export function createWebSocket(onMessage, onClose) {
  let ws
  let closed = false
  const connect = () => {
    if (closed) return
    try {
      ws = new WebSocket(`${WS_BASE}/api/v1/ws`)
      ws.onmessage = (e) => { try { onMessage(JSON.parse(e.data)) } catch {} }
      ws.onclose = () => { if (!closed && onClose) onClose(); ws = null }
      ws.onerror = () => { if (ws) ws.close() }
    } catch {}
  }
  connect()
  return {
    close: () => { closed = true; if (ws) ws.close() },
    send: (data) => { if (ws?.readyState === WebSocket.OPEN) ws.send(data) },
  }
}
