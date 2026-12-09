// Hand-written mirrors of the backend's Pydantic models (mkt_agent/schemas.py and api.py).
// Keep in sync when those change.

export interface AppConfig {
  model: string;
  num_competitors: number;
  max_competitors: number;
  news_days: number;
  cache_ttl_hours: number;
}

export interface ResearchSettings {
  num_competitors: number;
  news_days: number;
  review: boolean;
  use_cache: boolean;
}

export interface ResearchRequest extends ResearchSettings {
  company: string;
  website: string;
}

export interface CompanyProfile {
  name: string;
  website: string;
  industry: string;
  description: string;
  main_products: string[];
}

export interface Competitor {
  name: string;
  website: string;
  reason: string;
}

export interface PricingTier {
  plan: string;
  price: string;
  details: string;
}

export interface NewsItem {
  date: string;
  headline: string;
  summary: string;
  url: string;
}

export interface MarketPositioning {
  target_segment: string;
  value_proposition: string;
  differentiators: string[];
}

export type FreePlan = "Yes" | "No" | "Free trial only" | "Unknown";

export interface CompetitorCard {
  name: string;
  website: string;
  overview: string;
  pricing: PricingTier[];
  pricing_notes: string;
  starting_price: string;
  free_plan: FreePlan;
  core_features: string[];
  market_positioning: MarketPositioning;
  recent_news: NewsItem[];
  strengths: string[];
  weaknesses: string[];
}

export interface CompetitorReport {
  rank: number;
  competitor: Competitor;
  card: CompetitorCard | null;
  sources: string[];
  error: string;
}

export interface Briefing {
  executive_summary: string;
  key_takeaways: string[];
  pricing_comparison: string;
}

// ----- Runs -----

export type RunStatus = "running" | "review" | "done" | "error";

export type PipelineNode =
  | "profile_company"
  | "discover_competitors"
  | "review_competitors"
  | "research_competitor"
  | "compile_briefing";

export interface Step {
  node: PipelineNode;
  label: string;
  detail: string;
  elapsed_s: number;
}

export interface Proposal {
  profile: CompanyProfile;
  competitors: Competitor[];
}

export interface RunError {
  code: "rate_limit" | "pipeline_error";
  message: string;
}

export interface RunSnapshot {
  run_id: string;
  status: RunStatus;
  settings: { company: string; website: string; num_competitors: number; news_days: number; review: boolean };
  steps: Step[];
  proposal: Proposal | null;
  report_id: string | null;
  error: RunError | null;
}

// ----- Saved reports -----

export interface ReportSummary {
  id: string;
  company: string;
  generated_at: string;
}

export type ComparisonRow = Record<string, string>;

export interface ReportDetail {
  id: string;
  generated_at: string;
  settings: { company: string; website: string; num_competitors: number | null; news_days: number | null };
  profile: CompanyProfile;
  briefing: Briefing | null;
  competitors: CompetitorReport[];
  comparison: ComparisonRow[];
}
