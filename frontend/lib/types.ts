// Shapes returned by the FastAPI backend (see backend/routers).

export type User = { id: number; email: string }

export type Profile = {
  name: string | null
  email: string | null
  phone: string | null
  location: string | null
  country: string | null
  summary: string | null
  titles: string[]
  seniority: string | null
  years_experience: number | null
  skills: string[]
  education: string[]
  projects: string[]
  experience: string[]
  links: string[]
}

export type Resume = {
  resume_id: number
  is_active: boolean
  file_name: string | null
  created_at: string
  parsed_data?: Profile
}

export type Preferences = {
  titles: string[]
  seniority: string | null
  tz_min: string | null
  tz_max: string | null
  salary_floor: number | null
  excluded_companies: string[]
  daily_cap: number
}

export type RunStatus = "running" | "completed" | "failed" | "waiting_for_approval" | "expired"

export type RunSummary = {
  run_id: number
  status: RunStatus
  workflow_mode: "discover" | "prepare" | null
  error: string | null
  started_at: string | null
  finished_at: string | null
}

export type AuditEvent = {
  id: number
  run_id: number | null
  event_type: string
  actor: string
  detail: Record<string, unknown> | null
  created_at: string
}

export type RunStep = {
  event_type: string
  agent: string | null
  detail: Record<string, unknown> | null
  created_at: string
}

export type RunDetail = {
  run_id: number
  thread_id: string
  status: RunStatus
  error: string | null
  started_at: string
  finished_at: string | null
  steps: RunStep[]
  result: {
    workflow_mode: string | null
    final_status: string | null
    jobs_found: number
    matches: unknown[]
    approval_id: number | null
  } | null
}

export type MatchStatus = "new" | "shortlisted" | "rejected" | "applied"

export type Salary = {
  min?: number | null
  max?: number | null
  currency?: string | null
  period?: string | null
  text?: string | null
} | null

export type Match = {
  match_id: number
  job_id: number
  resume_id: number | null
  score: number
  rationale: string | null
  matched_skills: string[]
  gaps: string[]
  remote_eligibility: string | null
  location_verification_required: boolean
  status: MatchStatus
  created_at: string | null
  job: {
    title: string
    company: string | null
    description: string | null
    apply_url: string | null
    source: string | null
    remote_scope: string | null
    salary: Salary
    posted_at: string | null
  }
}

export type Draft = {
  cover_note: string
  answers: Record<string, string>
  needs_user: string[]
}

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired"

export type Approval = {
  approval_id: number
  match_id: number
  thread_id: string
  status: ApprovalStatus
  draft: Draft
  job: {
    job_id?: number
    title?: string
    company?: string | null
    apply_url?: string | null
    source?: string | null
  }
  match: { score?: number; rationale?: string | null; matched_skills?: string[]; gaps?: string[] }
  mode: string
  decided_at: string | null
  expires_at: string
}

export type Review = {
  message: string
  approval_id: number
  job: Approval["job"]
  match: Approval["match"]
  draft: Draft
  missing_information: string[]
  expires_at: string
}

export type PrepareResponse = {
  message: string
  match_id: number
  approval_id: number | null
  status: string
  review: Review | null
}

export type DecisionResponse = {
  approval_id: number
  decision: "approved" | "rejected"
  final_status: string | null
  workflow_status: string
  application: { status?: string; message?: string; application_id?: number; apply_url?: string }
  review: Review | null
  message: string
}

export type ApplicationStatus = "prepared" | "submitted" | "failed" | "needs_user"

export type Application = {
  id: number
  match_id: number
  job_id: number
  job_title: string
  company: string | null
  apply_url: string | null
  source: string | null
  mode: string
  status: ApplicationStatus
  submitted_at: string | null
  error: string | null
  payload?: { cover_note?: string; answers?: Record<string, string> } & Record<string, unknown>
  evidence_path?: string | null
}
