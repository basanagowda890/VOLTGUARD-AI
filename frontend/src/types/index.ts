export type BackendProfileRole = 'admin' | 'analyst' | 'investigator' | 'viewer';

export type UserRole =
  | 'Administrator'
  | 'Grid Analyst'
  | 'ML Engineer'
  | 'Investigator'
  | 'Viewer';

export interface UserAccount {
  id: string;
  fullName: string;
  email: string;
  role: UserRole;
  backendRole?: BackendProfileRole;
  status: 'Active' | 'Invited' | 'Suspended';
  department: string;
  lastActive: string;
  avatarInitials: string;
  avatarUrl?: string | null;
  permissions: string[];
}

export type RiskLevel = 'Low' | 'Medium' | 'High' | 'Critical';

export type ClassificationLabel = 'Normal' | 'Suspicious';

export type InvestigationStatus =
  | 'Pending'
  | 'Under Review'
  | 'Confirmed Suspicious'
  | 'Normal Usage'
  | 'Data Issue'
  | 'Closed';

export interface DatasetRecord {
  id: string;
  name: string;
  fileName: string;
  uploadDate: string;
  recordsCount: number;
  columnsCount: number;
  fileSizeBytes: number;
  fileSizeLabel: string;
  status: 'Validated' | 'Queued' | 'Needs Review' | 'Archived';
  dateRange: string;
  completenessPct: number;
  missingValues: number;
  duplicateRecords: number;
  nullValues: number;
  invalidValues: number;
  columns: DatasetColumnInfo[];
  previewRows: Record<string, string | number | null>[];
  isDemo: boolean;
}

export interface DatasetColumnInfo {
  name: string;
  dtype: 'string' | 'float64' | 'int64' | 'datetime';
  nonNullCount: number;
  nullCount: number;
  uniqueCount: number;
  sampleValue: string;
  qualityStatus: 'Healthy' | 'Warning' | 'Issue';
}

export interface ConsumerProfile {
  consumerId: string;
  accountZone: string;
  tariffCategory: 'Residential' | 'Commercial' | 'Industrial' | 'Agricultural';
  classification: ClassificationLabel;
  avgDailyKwh: number;
  variationPct: number;
  riskScore: number | null;
  riskLevel: RiskLevel;
  lastAnalysed: string;
  peakDemandKw: number;
  loadFactor: number;
  zeroReadDays: number;
  nightDayRatio: number;
  anomalyIndicators: string[];
  monthlySeries: {
    month: string;
    actualKwh: number;
    expectedKwh: number;
    peerAvgKwh: number;
  }[];
  dailySeries: {
    date: string;
    kwh: number;
    baselineKwh: number;
    anomalyScore: number;
    isFlagged: boolean;
  }[];
  detectionHistory: {
    id: string;
    date: string;
    model: string;
    riskScore: number;
    classification: ClassificationLabel;
    status: InvestigationStatus;
  }[];
}

export interface DetectionResultRecord {
  id: string;
  consumerId: string;
  datasetId: string;
  datasetName: string;
  predictedClassification: ClassificationLabel;
  riskScore: number;
  riskLevel: RiskLevel;
  modelConfidence: number | null;
  detectionModel: string;
  detectionDate: string;
  investigationStatus: InvestigationStatus;
  deviationPct: number;
  primarySignal: string;
  isDemo: boolean;
}

export interface FeatureContribution {
  feature: string;
  label: string;
  importance: number;
  direction: 'Increases Suspicion' | 'Reduces Suspicion';
  observedValue: string;
  baselineValue: string;
  explanation: string;
}

export interface MLModelDescriptor {
  id: string;
  name: string;
  algorithm:
    | 'Random Forest'
    | 'XGBoost'
    | 'MLP'
    | 'Wide & Deep CNN'
    | 'Dilated CNN'
    | 'Isolation Forest'
    | 'K-Means++'
    | 'DBSCAN';
  category: 'Supervised Ensemble' | 'Deep Learning' | 'Unsupervised Anomaly' | 'Clustering';
  version: string;
  status: 'Ready (Demo Baseline)' | 'Configured (Awaiting Backend)' | 'Archived';
  trainedDate: string | null;
  datasetUsed: string | null;
  supportsConfidence: boolean;
  description: string;
  hyperparameters: Record<string, string | number | boolean>;
  demoMetrics: {
    accuracy: number | null;
    precision: number | null;
    recall: number | null;
    f1Score: number | null;
    rocAuc: number | null;
    prAuc: number | null;
    trainingTimeSec: number | null;
  };
}

export interface InvestigationRecord {
  id: string;
  consumerId: string;
  detectionRef: string;
  riskLevel: RiskLevel;
  riskScore: number;
  status: InvestigationStatus;
  assignedInvestigator: string;
  openedDate: string;
  updatedDate: string;
  notes: string;
  resolution: string;
}

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  category: 'Authentication' | 'Dataset' | 'Detection' | 'ML Pipeline' | 'Administration';
  action: string;
  target: string;
  status: 'Success' | 'Pending Backend' | 'Warning';
  ipOrSource: string;
}

export type NotificationCategory =
  | 'New Early Warning'
  | 'Risk Level Increased'
  | 'Repeated Anomaly'
  | 'High-Priority Alert'
  | 'Critical Alert'
  | 'Investigation Update';

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  severity: 'info' | 'warning' | 'danger' | 'success';
  category?: NotificationCategory;
  consumerId?: string;
  alertId?: string;
  route?: string;
}

export type AlertType =
  | 'Unusual Consumption Reduction'
  | 'Unusual Consumption Increase'
  | 'Repeated Consumption Anomaly'
  | 'Sudden Behaviour Change'
  | 'Persistent Consumption Deviation';

export type AlertStatus =
  | 'New'
  | 'Reviewed'
  | 'Escalated'
  | 'Investigation Created'
  | 'Closed';

export interface AlertBaselinePoint {
  date: string;
  expectedKwh: number;
  actualKwh: number;
  isAnomaly: boolean;
}

export interface AlertRecord {
  id: string;
  consumerId: string;
  alertType: AlertType;
  riskLevel: RiskLevel;
  previousRiskLevel: RiskLevel;
  anomalyScore: number | null;
  alertDate: string;
  alertReason: string;
  detectionMethod: string;
  status: AlertStatus;
  investigationStatus: InvestigationStatus;
  investigationRef: string | null;
  repeatedAnomalyCount: number;
  deviationPct: number;
  baselineAvgKwh: number;
  currentAvgKwh: number;
  series: AlertBaselinePoint[];
  isDemo: boolean;
}

export interface AlertHistoryRecord {
  id: string;
  consumerId: string;
  alertType: AlertType;
  previousRisk: RiskLevel;
  finalRisk: RiskLevel;
  alertDate: string;
  closedDate: string;
  resolution: string;
  investigationOutcome: InvestigationStatus | 'Resolved Without Escalation';
  isDemo: boolean;
}

export interface RiskTimelineStep {
  period: string;
  riskLevel: RiskLevel;
  riskScore: number;
  anomalyCount: number;
  deviationPct: number;
  note: string;
}

export interface ConsumerRiskMonitoringRecord {
  consumerId: string;
  accountZone: string;
  tariffCategory: 'Residential' | 'Commercial' | 'Industrial' | 'Agricultural';
  currentRiskLevel: RiskLevel;
  previousRiskLevel: RiskLevel;
  repeatedAnomalyCount: number;
  consumptionDeviationPct: number;
  lastAnalysedDate: string;
  latestAlertId: string | null;
  timeline: RiskTimelineStep[];
  isDemo: boolean;
}

export interface EarlyWarningThresholdConfig {
  mediumScoreMin: number;
  highScoreMin: number;
  criticalScoreMin: number;
  repeatedAnomalyTrigger: number;
  isolationForestContamination: number;
}

export type ClusteringMethod = 'K-Means++' | 'DBSCAN';

export type LocationSourceType =
  | 'manual_area_assignment'
  | 'csv_import'
  | 'verified_backend'
  | 'demo_fixture';

export interface ConsumerLocationMappingPayload {
  consumer_id: string;
  latitude: number;
  longitude: number;
  area: string;
}

export interface GeographicConsumerRecord {
  consumer_id: string;
  latitude: number;
  longitude: number;
  area: string;
  feeder_id: string;
  classification: ClassificationLabel;
  risk_score: number | null;
  risk_level: RiskLevel;
  cluster_id: string | null;
  dbscan_cluster_id: string | null;
  avg_consumption: number;
  latest_detection_result: string;
  detection_status: InvestigationStatus;
  location_source?: LocationSourceType;
  isDemo: boolean;
}

export interface SelectedMapArea {
  id: string;
  area: string;
  latitude: number;
  longitude: number;
  createdAt: string;
  source: 'manual_selection' | 'nominatim_search';
}

export interface GeographicClusterRecord {
  cluster_id: string;
  method: ClusteringMethod;
  area: string;
  centerLat: number;
  centerLng: number;
  radiusMeters: number;
  clusterSize: number;
  suspiciousCount: number;
  avgRiskScore: number;
  isDemo: boolean;
}

export interface AreaRiskSummary {
  area: string;
  totalConsumers: number;
  normalConsumers: number;
  suspiciousConsumers: number;
  highRiskConsumers: number;
  lowCount: number;
  mediumCount: number;
  highCount: number;
  criticalCount: number;
  isDemo: boolean;
}
