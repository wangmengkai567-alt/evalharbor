export interface WindowConfig {
  basename?: string;
}

declare global {
  interface Window {
    Config?: WindowConfig;
  }
}

export interface ScoreSummary {
  valid: number;
  errors: number;
  scored_examples: number;
  run_mean: number | null;
  sample_mean: number | null;
}

export interface ResultSummary {
  metric: string | null;
  grading_version: string | null;
  example_count: number;
  planned: number;
  snapshot: string;
  recorded: number;
  missing: number;
  duplicates: number;
  unexpected: number;
  succeeded: number;
  failed: number;
  unknown: number;
  calculated: number;
  persisted: number;
  valid: number;
  succeeded_valid: number;
  conflicts: number;
  version_mismatches: number;
  recorded_versions: string[];
  primary: ScoreSummary;
  embedded: ScoreSummary;
  metrics: Record<string, ScoreSummary>;
  revision: string;
}

export interface ExperimentSummary {
  repetitions: number;
  missing_run_count: number;
  updated_at: string;
  result_summary: ResultSummary;
  id: string;
  dataset_id: string;
  dataset_version_id?: string;
  versionError?: string;
  name?: string;
  dataset_name: string;
  created_at?: string;
  example_count?: number;
  successful_run_count?: number;
  failed_run_count?: number;
  project_name?: string;
  metadata?: Record<string, unknown>;
}

export interface Annotation {
  name: string;
  label?: string;
  score?: number | null;
  explanation?: string;
  error?: string | null;
  end_time?: string;
  metadata?: { version?: string | null; grader_error?: string | null; invalid_score?: string; passed?: boolean | null };
}

export interface ExperimentRecord {
  experiment_id: string;
  primary_metric: string | null;
  grading_version: string | null;
  in_plan: boolean;
  example_id: string;
  repetition_number: number;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  reference_output?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  annotations?: Annotation[];
  trace_id: string | null;
  trace_project_name: string | null;
  trace_has_spans: boolean;
  latency_ms?: number;
  prompt_token_count?: number;
  completion_token_count?: number;
  calculated_cost?: number;
  error?: string | null;
}

export interface SpanNode {
  span_id: string;
  trace_id?: string;
  parent_id?: string | null;
  name: string;
  span_kind?: string;
  start_time: string;
  end_time: string;
  attributes?: Record<string, unknown>;
  events?: unknown[];
  status_code?: string;
  status_message?: string;
  synthetic?: boolean;
}

export interface AgentInfo {
  id: string;
  label: string;
  aliases?: string[];
}

export interface MetricCatalogEntry {
  name: string;
  kind?: "LLM" | "CODE";
  score_type?: "binary" | "graded" | "magnitude" | "ratio";
  positive_label?: string | null;
  labels?: string[];
  desc?: string;
  plain_language?: string;
  implementation?: {
    module?: string;
    logic?: string;
  };
  diagnostic_use?: string;
  higher_is_better?: boolean | null;
  output_contract?: {
    required_fields?: string[];
    score?: {
      type?: string;
      enum?: number[];
      minimum?: number;
      maximum?: number;
      integer_like?: boolean;
    };
    score_domain?: {
      kind?: "discrete_enum" | "continuous_range" | "discrete_integer_range";
      allowed_values?: number[];
      minimum?: number;
      maximum?: number;
      integer_like?: boolean;
    };
    label?: {
      enum?: string[];
      enum_or_pattern?: {
        enum?: string[];
        pattern?: string;
      };
    };
    positive_labels?: Array<string | null>;
    label_score_map?: Record<string, number>;
    label_bands?: Array<Record<string, string | number | boolean>>;
    notes?: string[];
  };
}

export interface MetricsCatalog {
  categories?: Record<
    string,
    {
      label_zh?: string;
      desc?: string;
      groups?: Record<
        string,
        {
          label?: string;
          label_zh?: string;
          source?: string;
          note?: string;
          metrics?: MetricCatalogEntry[];
        }
      >;
    }
  >;
}

export interface ExperimentContext {
  available: boolean;
  experiment?: {
    id?: string;
    name?: string;
    project_name?: string;
    created_at?: string;
    metadata?: Record<string, unknown>;
  };
  dataset?: { name?: string; description?: string };
  runs?: {
    runs?: number;
    ok_runs?: number;
    avg_latency_ms?: number;
    first_start_time?: string;
    last_end_time?: string;
  };
  inputs?: {
    domains?: string[];
    expected_actions?: string[];
    expected_outputs?: string[];
  };
  models?: { task?: { provider?: string; name?: string }[]; observed?: string[] };
  agent?: { names?: string[]; frameworks?: string[] };
}
