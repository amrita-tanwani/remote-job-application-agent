"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"

import { api, ApiError, json } from "@/lib/api"
import type { StandardAnswers } from "@/lib/standard-answers"
import type {
  Application,
  Approval,
  AuditEvent,
  DecisionResponse,
  Match,
  MatchStatus,
  Preferences,
  PrepareResponse,
  Profile,
  Resume,
  RunDetail,
  RunSummary,
  User,
} from "@/lib/types"

export const keys = {
  me: ["me"] as const,
  resume: ["resume"] as const,
  resumes: ["resumes"] as const,
  preferences: ["preferences"] as const,
  runs: ["runs"] as const,
  run: (id: number) => ["runs", id] as const,
  matches: (status?: string) => ["matches", status ?? "all"] as const,
  match: (id: number) => ["match", id] as const,
  approvals: (status?: string) => ["approvals", status ?? "all"] as const,
  approval: (id: number) => ["approval", id] as const,
  applications: (status?: string) => ["applications", status ?? "all"] as const,
  application: (id: number) => ["application", id] as const,
  audit: (type?: string) => ["audit", type ?? "all"] as const,
  extensionConnections: ["extension-connections"] as const,
  standardAnswers: ["standard-answers"] as const,
  learned: ["learned-answers"] as const,
  mailSettings: ["mail-settings"] as const,
  mailOptions: ["mail-options"] as const,
  emailApply: (id: number) => ["email-apply", id] as const,
}

/** 404 means "not created yet" for the resume and preferences. */
async function orNull<T>(promise: Promise<T>) {
  try {
    return await promise
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null
    throw error
  }
}

export const useMe = () =>
  useQuery({ queryKey: keys.me, queryFn: () => api<User>("users/me"), staleTime: 5 * 60_000 })

export const useResume = () =>
  useQuery({ queryKey: keys.resume, queryFn: () => orNull(api<Resume>("resumes/me")) })

export const useResumes = () =>
  useQuery({
    queryKey: keys.resumes,
    queryFn: () => api<{ total: number; resumes: Resume[] }>("resumes"),
  })

export const usePreferences = () =>
  useQuery({ queryKey: keys.preferences, queryFn: () => orNull(api<Preferences>("preferences")) })

export const useRuns = () =>
  useQuery({
    queryKey: keys.runs,
    // Job searches only. Drafting an application is also a workflow run,
    // but it belongs to approvals, not to this list.
    queryFn: () => api<{ total: number; runs: RunSummary[] }>("agent/runs?limit=20&mode=discover"),
    refetchInterval: (q) => (q.state.data?.runs.some((r) => r.status === "running") ? 4000 : false),
  })

export const useRun = (id: number | null) =>
  useQuery({
    queryKey: keys.run(id ?? 0),
    queryFn: () => api<RunDetail>(`agent/runs/${id}`),
    enabled: id != null,
    // Fallback while running, in case the live stream is cut by a proxy.
    refetchInterval: (query) => (query.state.data?.status === "running" ? 5000 : false),
  })

export const useMatches = (status?: string) =>
  useQuery({
    queryKey: keys.matches(status),
    queryFn: () =>
      api<{ total: number; matches: Match[] }>(
        `matches?limit=200${status ? `&status=${encodeURIComponent(status)}` : ""}`,
      ),
  })

export const useMatch = (id: number) =>
  useQuery({ queryKey: keys.match(id), queryFn: () => api<Match>(`matches/${id}`) })

export const useApprovals = (status?: string) =>
  useQuery({
    queryKey: keys.approvals(status),
    queryFn: () =>
      api<{ total: number; approvals: Approval[] }>(
        `approvals?limit=100${status ? `&status=${status}` : ""}`,
      ),
  })

export const useApproval = (id: number) =>
  useQuery({ queryKey: keys.approval(id), queryFn: () => api<Approval>(`approvals/${id}`) })

export const useApplications = (status?: string) =>
  useQuery({
    queryKey: keys.applications(status),
    queryFn: () =>
      api<{ applications: Application[] }>(
        `applications?limit=100${status ? `&status=${status}` : ""}`,
      ),
  })

export const useApplication = (id: number) =>
  useQuery({
    queryKey: keys.application(id),
    queryFn: () =>
      api<{ application: Application }>(`applications/${id}`).then((r) => r.application),
  })

export const useAudit = (eventType?: string) =>
  useQuery({
    queryKey: keys.audit(eventType),
    queryFn: () =>
      api<{ events: AuditEvent[] }>(
        `audit/events?limit=200${eventType ? `&event_type=${encodeURIComponent(eventType)}` : ""}`,
      ),
  })

// ---------------------------------------------------------------- mutations

export function useUploadResume() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (file: File) => {
      const body = new FormData()
      body.append("file", file)
      return api<{ resume_id: number; parsed_data: Profile }>("resumes", { method: "POST", body })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.resume })
      qc.invalidateQueries({ queryKey: keys.resumes })
      // The match list follows the active resume.
      qc.invalidateQueries({ queryKey: ["matches"] })
    },
  })
}

export function useSaveProfile() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (profile: Profile) =>
      api<{ parsed_data: Profile }>("resumes/me", { method: "PUT", body: json(profile) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.resume }),
  })
}

export function useActivateResume() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) =>
      api<Resume>(`resumes/${id}`, { method: "PATCH", body: json({ is_active: true }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.resume })
      qc.invalidateQueries({ queryKey: keys.resumes })
      // The match list follows the active resume.
      qc.invalidateQueries({ queryKey: ["matches"] })
    },
  })
}

export function useDeleteResume() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api(`resumes/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.resume })
      qc.invalidateQueries({ queryKey: keys.resumes })
      // The match list follows the active resume.
      qc.invalidateQueries({ queryKey: ["matches"] })
    },
  })
}

export function useSavePreferences() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (prefs: Preferences) =>
      api<{ preferences: Preferences }>("preferences", { method: "PUT", body: json(prefs) }),
    onSuccess: (data) => qc.setQueryData(keys.preferences, data.preferences),
  })
}

export function useStartRun() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api<{ run_id: number; status: string }>("agent/runs", { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.runs }),
  })
}

export function useSetMatchStatus() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, status }: { id: number; status: Exclude<MatchStatus, "applied"> }) =>
      api<Match>(`matches/${id}`, { method: "PATCH", body: json({ status }) }),
    onSuccess: (match) => {
      qc.setQueryData(keys.match(match.match_id), match)
      qc.invalidateQueries({ queryKey: ["matches"] })
    },
  })
}

export function usePrepareMatch() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api<PrepareResponse>(`matches/${id}/prepare`, { method: "POST" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["approvals"] })
      qc.invalidateQueries({ queryKey: keys.runs })
    },
  })
}

export function useDecide() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      decision,
      edited,
      idempotencyKey,
    }: {
      id: number
      decision: "approved" | "rejected"
      edited?: { cover_note?: string; answers?: Record<string, string> }
      idempotencyKey: string
    }) =>
      api<DecisionResponse>(`approvals/${id}/decision`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: json({ decision, ...(edited ? { edited_draft: edited } : {}) }),
      }),
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: keys.approval(vars.id) })
      qc.invalidateQueries({ queryKey: ["approvals"] })
      qc.invalidateQueries({ queryKey: ["applications"] })
      qc.invalidateQueries({ queryKey: ["matches"] })
      // Match detail pages show the approval/application state too.
      qc.invalidateQueries({ queryKey: ["match"] })
      qc.invalidateQueries({ queryKey: keys.runs })
    },
  })
}

export function useMarkSubmitted() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api(`applications/${id}/mark-submitted`, { method: "POST" }),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: keys.application(id) })
      qc.invalidateQueries({ queryKey: ["applications"] })
    },
  })
}

export function useDeleteMyData() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api<{ deleted: Record<string, number> }>("users/me/data", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries(),
  })
}

export function useDeleteAccount() {
  return useMutation({
    mutationFn: (password: string) =>
      api<{ deleted: Record<string, number> }>("users/me", {
        method: "DELETE",
        body: json({ password }),
      }),
  })
}

// ---------------------------------------------------------- browser extension

export type ExtensionConnection = {
  id: number
  label: string
  created_at: string
  last_used_at: string | null
}

export const useExtensionConnections = () =>
  useQuery({
    queryKey: keys.extensionConnections,
    queryFn: () => api<{ connections: ExtensionConnection[] }>("extension/connections"),
  })

export function useCreatePairingCode() {
  return useMutation({
    mutationFn: () =>
      api<{ code: string; expires_at: string }>("extension/pairing-codes", { method: "POST" }),
  })
}

export function useRevokeConnection() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number) => api(`extension/connections/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.extensionConnections }),
  })
}

export type ApplySession = {
  session_id: string
  application_id: number
  apply_url: string | null
  expires_at: string
}

/** Arm one approved application for the extension (30 minutes). */
export function useStartApplySession() {
  return useMutation({
    mutationFn: (applicationId: number) =>
      api<ApplySession>(`applications/${applicationId}/apply-session`, { method: "POST" }),
  })
}

// ------------------------------------------------------------ saved answers

export const useStandardAnswers = () =>
  useQuery({
    queryKey: keys.standardAnswers,
    queryFn: () => api<{ answers: StandardAnswers }>("preferences/answers").then((r) => r.answers),
  })

/** Merge: a value replaces the saved one, "" removes it. */
export function useSaveStandardAnswers() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (changes: StandardAnswers) =>
      api<{ answers: StandardAnswers }>("preferences/answers", { method: "PATCH", body: json(changes) }),
    onSuccess: (data) => qc.setQueryData(keys.standardAnswers, data.answers),
  })
}

// ------------------------------------------------------------- email apply

/** SMTP providers the form offers. */
export type SmtpProvider = "gmail" | "outlook" | "zoho" | "custom"
/** "gmail_api": Gmail connected with Google OAuth, sent over HTTPS. */
export type MailProvider = SmtpProvider | "gmail_api"

export type MailSettings = {
  provider: MailProvider
  smtp_host: string
  smtp_port: number
  security: "starttls" | "ssl" | "https"
  username: string
  from_email: string
  from_name: string | null
  has_password: boolean
  verified_at: string | null
  updated_at: string | null
}

export type MailSettingsInput = {
  provider: SmtpProvider
  username: string
  password?: string
  from_email?: string
  from_name?: string
  smtp_host?: string
  smtp_port?: number
  security?: "starttls" | "ssl"
}

export const useMailSettings = () =>
  useQuery({
    queryKey: keys.mailSettings,
    queryFn: () => api<{ settings: MailSettings | null }>("mail/settings").then((r) => r.settings),
  })

export const useMailOptions = () =>
  useQuery({
    queryKey: keys.mailOptions,
    queryFn: () => api<{ gmail_api: boolean }>("mail/options"),
    staleTime: 5 * 60_000,
  })

/** Google's consent URL for Connect Gmail; the caller sends the browser there. */
export function useStartGmail() {
  return useMutation({
    mutationFn: (fromName?: string) =>
      api<{ url: string }>("mail/google/start", { method: "POST", body: json({ from_name: fromName || undefined }) }),
  })
}

export function useSaveMailSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: MailSettingsInput) =>
      api<{ settings: MailSettings }>("mail/settings", { method: "PUT", body: json(input) }),
    onSuccess: (data) => {
      qc.setQueryData(keys.mailSettings, data.settings)
      qc.invalidateQueries({ queryKey: ["email-apply"] })
    },
  })
}

export function useTestMailSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api<{ ok: boolean; settings: MailSettings }>("mail/settings/test", { method: "POST" }),
    onSuccess: (data) => qc.setQueryData(keys.mailSettings, data.settings),
  })
}

export function useDeleteMailSettings() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => api("mail/settings", { method: "DELETE" }),
    onSuccess: () => {
      qc.setQueryData(keys.mailSettings, null)
      qc.invalidateQueries({ queryKey: ["email-apply"] })
    },
  })
}

export type EmailApply = {
  application_id: number
  status: string
  job: { title: string; company: string; apply_url: string; source: string }
  candidates: { email: string; source: "description" | "page"; context: string; page_host?: string | null }[]
  subject: string
  subject_from_posting: boolean
  body: string
  instructions: string[]
  ai_traps: string[]
  attachment: { available: boolean; file_name: string | null }
  mail: MailSettings | null
  sent: { to: string; subject: string; at: string; from: string; resume_attached: boolean } | null
}

export const useEmailApply = (applicationId: number, enabled = true) =>
  useQuery({
    queryKey: keys.emailApply(applicationId),
    queryFn: () => api<EmailApply>(`applications/${applicationId}/email-apply`),
    enabled,
  })

export function useSendApplicationEmail() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...body }: { id: number; to: string; subject: string; body: string; attach_resume: boolean }) =>
      api<{ status: string }>(`applications/${id}/send-email`, { method: "POST", body: json(body) }),
    onSuccess: (_, { id }) => {
      qc.invalidateQueries({ queryKey: keys.application(id) })
      qc.invalidateQueries({ queryKey: keys.emailApply(id) })
      qc.invalidateQueries({ queryKey: ["applications"] })
    },
  })
}

// ---------------------------------------------------------- learned answers

export type LearnedAnswer = {
  id: number
  question: string
  type: string
  personal: boolean
  answer: string
  choices: string[]
  source_host: string | null
  use_count: number
  updated_at: string | null
}

export const useLearnedAnswers = () =>
  useQuery({
    queryKey: keys.learned,
    queryFn: () =>
      api<{ learning_enabled: boolean; personal_enabled: boolean; items: LearnedAnswer[] }>("preferences/learned"),
  })

export function useSetLearning() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (change: { enabled?: boolean; personal?: boolean }) =>
      api<{ learning_enabled: boolean; personal_enabled: boolean; deleted: number }>("preferences/learned/settings", {
        method: "PUT",
        body: json(change),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.learned }),
  })
}

export function useUpdateLearned() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, answer }: { id: number; answer: string }) =>
      api(`preferences/learned/${id}`, { method: "PATCH", body: json({ answer }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.learned }),
  })
}

export function useDeleteLearned() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id: number | "all") =>
      api(id === "all" ? "preferences/learned" : `preferences/learned/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.learned }),
  })
}
