import type {
  AgentAuthMode,
  AgentAuthStatus,
  AgentAvailability,
  AgentCommand,
  AgentEvent,
  AgentSettings,
  AppPreferences,
  Assistant,
  Attachment,
  BranchInfo,
  ChangedLines,
  CommitDetail,
  CommitGraph,
  CommitLog,
  CommitManyResult,
  CreatedWorktree,
  CreateTerminalRequest,
  DirListing,
  FileContent,
  FileDiff,
  FileEvent,
  ContentSearchResponse,
  CurrentPullRequestResponse,
  FileSearchResponse,
  FleetDigest,
  KillPortResult,
  LineBlame,
  MachineLoad,
  OpenKind,
  PlanUsage,
  PortScan,
  PullRequestResult,
  PermissionAnswer,
  PermissionRequest,
  Repo,
  SessionInfo,
  TerminalBuffer,
  TerminalInfo,
  TranscriptSearchMode,
  TranscriptSearchResponse,
  TreeListing,
  Worktree,
  WorktreeOverrides,
  WorktreeSettings,
  WorktreeStatus,
} from "sylva-shared";

/** Mirrors the server's OpenPullRequests; kept here to avoid a shared-type churn. */
export interface OpenPullRequests {
  pulls:
    | {
        number: number;
        title: string;
        url: string;
        draft: boolean;
        branch: string;
        author: string;
        updatedAt: string;
        isCurrent: boolean;
      }[]
    | null;
  fallbackUrl: string | null;
  reason: string | null;
}

export class ApiFailure extends Error {
  status: number;
  detail?: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: init?.body ? { "content-type": "application/json" } : undefined,
    ...init,
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiFailure(
      res.status,
      typeof body.error === "string" ? body.error : `Request failed (${res.status})`,
      typeof body.detail === "string" ? body.detail : undefined,
    );
  }
  return body as T;
}

export const api = {
  listRepos: () => request<Repo[]>("/api/repos"),
  registerRepo: (path: string) =>
    request<Repo>("/api/repos", { method: "POST", body: JSON.stringify({ path }) }),
  createRepo: (parentPath: string, name: string) =>
    request<Repo>("/api/repos/create", {
      method: "POST",
      body: JSON.stringify({ parentPath, name }),
    }),
  removeRepo: (repoId: string) =>
    request<{ ok: true }>(`/api/repos/${repoId}`, { method: "DELETE" }),

  listWorktrees: (repoId: string) => request<Worktree[]>(`/api/repos/${repoId}/worktrees`),
  createWorktree: (
    repoId: string,
    body: { branch: string; baseRef?: string; path?: string; pull?: boolean },
  ) =>
    request<CreatedWorktree>(`/api/repos/${repoId}/worktrees`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  removeWorktree: (worktreeId: string, force: boolean, deleteBranch: boolean) =>
    request<{ ok: true }>(`/api/worktrees/${worktreeId}`, {
      method: "DELETE",
      body: JSON.stringify({ force, deleteBranch }),
    }),

  /** Every assistant in a repo, across its worktrees; the sidebar groups them. */
  listAssistants: (repoId: string) => request<Assistant[]>(`/api/repos/${repoId}/assistants`),
  worktreeAssistants: (worktreeId: string) =>
    request<Assistant[]>(`/api/worktrees/${worktreeId}/assistants`),
  createAssistant: (worktreeId: string, name: string) =>
    request<Assistant>(`/api/worktrees/${worktreeId}/assistants`, {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  renameAssistant: (assistantId: string, name: string) =>
    request<Assistant>(`/api/assistants/${assistantId}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),
  removeAssistant: (assistantId: string) =>
    request<{ ok: true }>(`/api/assistants/${assistantId}`, { method: "DELETE" }),

  getFocus: () => request<{ worktreeId: string | null }>("/api/focus"),
  setFocus: (worktreeId: string | null) =>
    request<{ worktreeId: string | null }>("/api/focus", {
      method: "POST",
      body: JSON.stringify({ worktreeId }),
    }),

  /**
   * Everything the panes hold. The server watches this set, so a worktree in
   * the second pane streams as live as the one in the first.
   */
  setOpenWorktrees: (worktreeIds: string[]) =>
    request<{ worktreeIds: string[] }>("/api/open-worktrees", {
      method: "POST",
      body: JSON.stringify({ worktreeIds }),
    }),

  status: (worktreeId: string) => request<WorktreeStatus>(`/api/worktrees/${worktreeId}/status`),
  diff: (worktreeId: string, path: string, staged: boolean) =>
    request<FileDiff>(
      `/api/worktrees/${worktreeId}/diff?path=${encodeURIComponent(path)}&staged=${staged ? "1" : "0"}`,
    ),
  stage: (worktreeId: string, paths: string[] | "all") =>
    request<{ ok: true }>(`/api/worktrees/${worktreeId}/stage`, {
      method: "POST",
      body: JSON.stringify(paths === "all" ? { all: true } : { paths }),
    }),
  /** Throws changes away. Nothing behind it — confirm before calling. */
  discard: (worktreeId: string, paths: string[] | "all") =>
    request<{ ok: true }>(`/api/worktrees/${worktreeId}/discard`, {
      method: "POST",
      body: JSON.stringify(paths === "all" ? { all: true } : { paths }),
    }),
  unstage: (worktreeId: string, paths: string[] | "all") =>
    request<{ ok: true }>(`/api/worktrees/${worktreeId}/unstage`, {
      method: "POST",
      body: JSON.stringify(paths === "all" ? { all: true } : { paths }),
    }),
  commit: (worktreeId: string, message: string) =>
    request<{ head: string }>(`/api/worktrees/${worktreeId}/commit`, {
      method: "POST",
      body: JSON.stringify({ message }),
    }),
  commitMany: (worktreeIds: string[], message: string) =>
    request<CommitManyResult>("/api/worktrees/commit-many", {
      method: "POST",
      body: JSON.stringify({ worktreeIds, message }),
    }),
  recentFiles: (worktreeId: string) =>
    request<FileEvent[]>(`/api/worktrees/${worktreeId}/recent-files`),
  commitMessage: (worktreeId: string) =>
    request<{ message: string }>(`/api/worktrees/${worktreeId}/commit-message`, {
      method: "POST",
      body: "{}",
    }),

  branches: (repoId: string) => request<BranchInfo[]>(`/api/repos/${repoId}/branches`),
  fetchRepo: (repoId: string) =>
    request<{ ok: true }>(`/api/repos/${repoId}/fetch`, { method: "POST", body: "{}" }),
  push: (worktreeId: string, setUpstream: boolean) =>
    request<{ output: string }>(`/api/worktrees/${worktreeId}/push`, {
      method: "POST",
      body: JSON.stringify({ setUpstream }),
    }),
  pull: (worktreeId: string) =>
    request<{ output: string }>(`/api/worktrees/${worktreeId}/pull`, {
      method: "POST",
      body: "{}",
    }),

  session: (worktreeId: string) =>
    request<{
      session: SessionInfo | null;
      pendingPermissions: PermissionRequest[];
      availability: AgentAvailability;
    }>(`/api/worktrees/${worktreeId}/session`),
  listSessions: () => request<SessionInfo[]>("/api/sessions"),

  /** Every request waiting on an answer, for rebuilding state after a reload. */
  listPermissions: () => request<PermissionRequest[]>("/api/permissions"),
  transcript: (worktreeId: string) =>
    request<AgentEvent[]>(`/api/worktrees/${worktreeId}/session/transcript`),
  prompt: (worktreeId: string, text: string) =>
    request<SessionInfo>(`/api/worktrees/${worktreeId}/session/prompt`, {
      method: "POST",
      body: JSON.stringify({ text }),
    }),
  /** Forget this dryad's conversation, transcript and running cost. */
  clearSession: (worktreeId: string) =>
    request<{ ok: true }>(`/api/worktrees/${worktreeId}/session`, { method: "DELETE" }),
  interrupt: (worktreeId: string) =>
    request<SessionInfo>(`/api/worktrees/${worktreeId}/session/interrupt`, {
      method: "POST",
      body: "{}",
    }),
  removeQueued: (worktreeId: string, promptId: string) =>
    request<SessionInfo>(`/api/worktrees/${worktreeId}/session/queue/${promptId}`, {
      method: "DELETE",
    }),
  answerPermission: (requestId: string, answer: PermissionAnswer) =>
    request<{ ok: true }>("/api/permissions/answer", {
      method: "POST",
      body: JSON.stringify({ requestId, answer }),
    }),
  graph: (worktreeId: string) => request<CommitGraph>(`/api/worktrees/${worktreeId}/graph`),
  log: (worktreeId: string, skip: number, all: boolean) =>
    request<CommitLog>(`/api/worktrees/${worktreeId}/log?skip=${skip}&all=${all ? "1" : "0"}`),
  commitDetail: (worktreeId: string, sha: string) =>
    request<CommitDetail>(`/api/worktrees/${worktreeId}/commits/${sha}`),
  commitDiff: (worktreeId: string, sha: string, path: string) =>
    request<FileDiff>(
      `/api/worktrees/${worktreeId}/commits/${sha}/diff?path=${encodeURIComponent(path)}`,
    ),
  tree: (worktreeId: string, path = "") =>
    request<TreeListing>(`/api/worktrees/${worktreeId}/tree?path=${encodeURIComponent(path)}`),
  fileContent: (worktreeId: string, path: string) =>
    request<FileContent>(`/api/worktrees/${worktreeId}/file?path=${encodeURIComponent(path)}`),
  saveFile: (worktreeId: string, path: string, content: string) =>
    request<FileContent>(`/api/worktrees/${worktreeId}/file`, {
      method: "PUT",
      body: JSON.stringify({ path, content }),
    }),
  searchContent: (worktreeId: string, q: string) =>
    request<ContentSearchResponse>(
      `/api/worktrees/${worktreeId}/search-content?q=${encodeURIComponent(q)}`,
    ),
  /** Who last touched one line. Asked per caret position. */
  blame: (worktreeId: string, path: string, line: number) =>
    request<LineBlame>(
      `/api/worktrees/${worktreeId}/blame?path=${encodeURIComponent(path)}&line=${line}`,
    ),
  /** Which lines of a file differ from the last commit, for the gutter. */
  changedLines: (worktreeId: string, path: string) =>
    request<ChangedLines>(
      `/api/worktrees/${worktreeId}/changed-lines?path=${encodeURIComponent(path)}`,
    ),
  /** Every registered worktree's status, for the fleet digest. */
  fleet: () => request<FleetDigest>("/api/fleet"),
  openPulls: (worktreeId: string) =>
    request<OpenPullRequests>(`/api/worktrees/${worktreeId}/pulls`),
  /** The pull request for this worktree's branch, shown inline in the Git tab. */
  currentPull: (worktreeId: string) =>
    request<CurrentPullRequestResponse>(`/api/worktrees/${worktreeId}/pull`),
  /** What's left of the Claude plan — shared across every pane. */
  usage: () => request<PlanUsage>("/api/usage"),

  machine: () => request<MachineLoad>("/api/machine"),
  /** Which dryads touched a file, or said a thing, across every session. */
  searchTranscripts: (q: string, mode: TranscriptSearchMode) =>
    request<TranscriptSearchResponse>(
      `/api/transcripts/search?q=${encodeURIComponent(q)}&mode=${mode}`,
    ),
  searchFiles: (worktreeId: string, q: string) =>
    request<FileSearchResponse>(
      `/api/worktrees/${worktreeId}/search-files?q=${encodeURIComponent(q)}`,
    ),

  terminals: (worktreeId: string) =>
    request<TerminalInfo[]>(`/api/worktrees/${worktreeId}/terminals`),
  openTerminal: (worktreeId: string, body: CreateTerminalRequest = {}) =>
    request<TerminalInfo>(`/api/worktrees/${worktreeId}/terminals`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  terminalBuffer: (terminalId: string) =>
    request<TerminalBuffer>(`/api/terminals/${terminalId}/buffer`),
  closeTerminal: (terminalId: string) =>
    request<{ ok: true }>(`/api/terminals/${terminalId}`, { method: "DELETE" }),
  listTerminals: () => request<TerminalInfo[]>("/api/terminals"),
  createPr: (worktreeId: string, opts: { draft: boolean; title?: string; body?: string }) =>
    request<PullRequestResult>(`/api/worktrees/${worktreeId}/pr`, {
      method: "POST",
      body: JSON.stringify(opts),
    }),
  /**
   * Hand a worktree — or one file inside it, when `path` is given — to the
   * editor, the file browser, a terminal, or whatever the desktop thinks owns
   * this kind of file.
   */
  openExternally: (worktreeId: string, kind: OpenKind, path?: string) =>
    request<{ ok: true; ran: string }>(`/api/worktrees/${worktreeId}/open`, {
      method: "POST",
      body: JSON.stringify(path === undefined ? { kind } : { kind, path }),
    }),

  /** The slash commands this dryad answers to, for the `/` popup. */
  listCommands: (worktreeId: string) =>
    request<AgentCommand[]>(`/api/worktrees/${worktreeId}/commands`),

  preferences: () => request<AppPreferences>("/api/preferences"),
  setPreferences: (prefs: AppPreferences) =>
    request<AppPreferences>("/api/preferences", { method: "PUT", body: JSON.stringify(prefs) }),

  /** How agents sign in. The key is never sent back, only its last four characters. */
  agentAuth: () => request<AgentAuthStatus>("/api/auth"),
  /** `apiKey` absent keeps the saved key, null forgets it, a string replaces it. */
  setAgentAuth: (body: { mode: AgentAuthMode; apiKey?: string | null }) =>
    request<AgentAuthStatus>("/api/auth", { method: "PUT", body: JSON.stringify(body) }),

  globalSettings: () => request<AgentSettings>("/api/settings"),
  setGlobalSettings: (settings: AgentSettings) =>
    request<AgentSettings>("/api/settings", { method: "PUT", body: JSON.stringify(settings) }),

  worktreeSettings: (worktreeId: string) =>
    request<WorktreeSettings>(`/api/worktrees/${worktreeId}/settings`),
  setWorktreeOverrides: (worktreeId: string, overrides: WorktreeOverrides) =>
    request<WorktreeSettings>(`/api/worktrees/${worktreeId}/settings`, {
      method: "PUT",
      body: JSON.stringify(overrides),
    }),

  /** Who is holding these ports — or every listener, when asked about none. */
  scanPorts: (ports: number[]) =>
    request<PortScan>(`/api/tools/ports${ports.length ? `?ports=${ports.join(",")}` : ""}`),
  killPorts: (ports: number[]) =>
    request<{ results: KillPortResult[] }>("/api/tools/kill-port", {
      method: "POST",
      body: JSON.stringify({ ports }),
    }),

  browse: (path?: string) =>
    request<DirListing>(`/api/browse${path ? `?path=${encodeURIComponent(path)}` : ""}`),

  async attach(worktreeId: string, file: File): Promise<Attachment> {
    const form = new FormData();
    form.append("file", file, file.name);
    const res = await fetch(`/api/worktrees/${worktreeId}/attachments`, {
      method: "POST",
      body: form,
    });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new ApiFailure(
        res.status,
        typeof body.error === "string" ? body.error : "Upload failed",
        typeof body.detail === "string" ? body.detail : undefined,
      );
    }
    return body as unknown as Attachment;
  },
};
