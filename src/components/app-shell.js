"use client";

import { useEffect, useMemo, useState } from "react";
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors } from "@dnd-kit/core";
import { CSS } from "@dnd-kit/utilities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { cn } from "@/lib/cn";
import { PRIORITY_COLORS, STATUS_LABELS } from "@/lib/constants";

const TABS = ["board", "list", "timeline", "sprint", "reports"];

async function apiFetch(path, { method = "GET", body, userId, signal } = {}) {
  const headers = {};
  if (userId) headers["x-user-id"] = userId;
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Request failed");
  return payload;
}

function BoardColumn({ column, issues, onOpen }) {
  const { setNodeRef, isOver } = useDroppable({ id: `column:${column.id}` });
  return (
    <section ref={setNodeRef} className={cn("board-column", isOver && "column-hover")}>
      <header><h3>{column.name}</h3><span>{issues.length}</span></header>
      <div className="board-column-body">{issues.map((issue) => <IssueCard key={issue.id} issue={issue} onOpen={onOpen} />)}</div>
    </section>
  );
}

function IssueCard({ issue, onOpen }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: `issue:${issue.id}` });
  return (
    <button
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), opacity: isDragging ? 0.6 : 1 }}
      className="issue-card"
      type="button"
      onClick={() => onOpen(issue.id)}
      {...listeners}
      {...attributes}
    >
      <div className="issue-card-header">
        <span className="issue-key">{issue.key}</span>
        <span>{STATUS_LABELS[issue.status]}</span>
      </div>
      <h4>{issue.title}</h4>
      <div className="issue-card-meta">
        <span style={{ color: PRIORITY_COLORS[issue.priority] }}>{issue.priority}</span>
        <span>{issue.assignee?.name || "Unassigned"}</span>
      </div>
    </button>
  );
}

export function AppShell() {
  const queryClient = useQueryClient();
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const [selectedUserId, setSelectedUserId] = useState("");
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [tab, setTab] = useState("board");
  const [issueId, setIssueId] = useState("");
  const [queryInput, setQueryInput] = useState("");
  const [queryText, setQueryText] = useState("");
  const [comment, setComment] = useState("");
  const [minutes, setMinutes] = useState("60");
  const [bulkStatus, setBulkStatus] = useState("IN_PROGRESS");
  const [bulkIds, setBulkIds] = useState([]);

  useEffect(() => {
    const timer = setTimeout(() => setQueryText(queryInput.trim()), 320);
    return () => clearTimeout(timer);
  }, [queryInput]);

  const users = useQuery({
    queryKey: ["users", selectedUserId || "anon"],
    queryFn: ({ signal }) => apiFetch("/api/users", { userId: selectedUserId || null, signal }),
  });

  const effectiveUserId = selectedUserId || users.data?.currentUser?.id || "";

  const dashboardKey = [
    "dashboard",
    effectiveUserId,
    selectedWorkspaceId || "auto",
    selectedProjectId || "auto",
    queryText,
  ];

  const dashboard = useQuery({
    queryKey: dashboardKey,
    enabled: Boolean(effectiveUserId),
    queryFn: ({ signal }) => {
      const params = new URLSearchParams();
      if (selectedWorkspaceId) params.set("workspaceId", selectedWorkspaceId);
      if (selectedProjectId) params.set("projectId", selectedProjectId);
      if (queryText) params.set("q", queryText);
      return apiFetch(`/api/dashboard?${params.toString()}`, {
        userId: effectiveUserId,
        signal,
      });
    },
  });

  const effectiveWorkspaceId = selectedWorkspaceId || dashboard.data?.selectedWorkspaceId || "";
  const effectiveProjectId = selectedProjectId || dashboard.data?.selectedProjectId || "";

  const notifications = useQuery({
    queryKey: ["notifications", effectiveUserId],
    enabled: Boolean(effectiveUserId),
    queryFn: ({ signal }) => apiFetch("/api/notifications", { userId: effectiveUserId, signal }),
  });

  const sprints = useQuery({
    queryKey: ["sprints", effectiveUserId, effectiveProjectId],
    enabled: Boolean(effectiveUserId && effectiveProjectId),
    queryFn: ({ signal }) =>
      apiFetch(`/api/sprints?projectId=${effectiveProjectId}`, { userId: effectiveUserId, signal }),
  });

  const reports = useQuery({
    queryKey: ["reports", effectiveUserId, effectiveProjectId],
    enabled: Boolean(effectiveUserId && effectiveProjectId && tab === "reports"),
    queryFn: ({ signal }) =>
      apiFetch(`/api/reports?projectId=${effectiveProjectId}`, {
        userId: effectiveUserId,
        signal,
      }),
  });

  const move = useMutation({
    mutationFn: ({ movedIssueId, columnId }) =>
      apiFetch("/api/issues/move", {
        method: "POST",
        userId: effectiveUserId,
        body: { projectId: effectiveProjectId, issueId: movedIssueId, columnId, toPosition: 999 },
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: dashboardKey }),
  });

  const patchIssue = useMutation({
    mutationFn: (payload) =>
      apiFetch("/api/issues", {
        method: "PATCH",
        userId: effectiveUserId,
        body: { projectId: effectiveProjectId, ...payload },
      }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: dashboardKey });
      queryClient.invalidateQueries({ queryKey: ["reports"] });
    },
  });

  const addComment = useMutation({
    mutationFn: (payload) =>
      apiFetch("/api/issues/comment", {
        method: "POST",
        userId: effectiveUserId,
        body: { projectId: effectiveProjectId, ...payload },
      }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: dashboardKey });
      queryClient.invalidateQueries({ queryKey: ["notifications"] });
    },
  });

  const addTime = useMutation({
    mutationFn: (payload) =>
      apiFetch("/api/time-entries", {
        method: "POST",
        userId: effectiveUserId,
        body: { projectId: effectiveProjectId, ...payload },
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: dashboardKey }),
  });

  const planSprint = useMutation({
    mutationFn: ({ issueIds, sprintId }) =>
      apiFetch("/api/sprints/plan", {
        method: "POST",
        userId: effectiveUserId,
        body: { projectId: effectiveProjectId, issueIds, sprintId },
      }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: dashboardKey });
      queryClient.invalidateQueries({ queryKey: ["sprints"] });
    },
  });

  const markRead = useMutation({
    mutationFn: () =>
      apiFetch("/api/notifications", { method: "PATCH", userId: effectiveUserId, body: {} }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["notifications"] }),
  });

  const columns = useMemo(() => dashboard.data?.board?.columns ?? [], [dashboard.data?.board?.columns]);
  const issues = useMemo(() => dashboard.data?.issues ?? [], [dashboard.data?.issues]);
  const grouped = useMemo(() => {
    const map = columns.reduce((acc, column) => ({ ...acc, [column.id]: [] }), {});
    for (const issue of issues) if (issue.columnId && map[issue.columnId]) map[issue.columnId].push(issue);
    for (const list of Object.values(map)) list.sort((a, b) => a.position - b.position);
    return map;
  }, [columns, issues]);

  const activeIssue = issues.find((item) => item.id === issueId);
  const workspace = (dashboard.data?.workspaces || []).find((item) => item.id === effectiveWorkspaceId);
  const activeSprint = (sprints.data?.sprints || []).find((item) => item.state === "ACTIVE");
  const backlog = issues.filter((item) => !item.sprintId);

  const onDragEnd = (event) => {
    if (!event.over?.id || !event.active?.id) return;
    move.mutate({
      movedIssueId: String(event.active.id).replace("issue:", ""),
      columnId: String(event.over.id).replace("column:", ""),
    });
  };

  if (users.isLoading || dashboard.isLoading) return <div className="screen-centered">Loading workspace...</div>;

  return (
    <div className="app-shell">
      <header className="topbar">
        <h1>Team Project Management Platform</h1>
        <div className="topbar-controls">
          <select value={effectiveUserId} onChange={(e) => setSelectedUserId(e.target.value)}>
            {(users.data?.users || []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          <select value={effectiveWorkspaceId} onChange={(e) => { setSelectedWorkspaceId(e.target.value); setSelectedProjectId(""); }}>
            {(dashboard.data?.workspaces || []).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
          <select value={effectiveProjectId} onChange={(e) => setSelectedProjectId(e.target.value)}>
            {(workspace?.projects || []).map((p) => <option key={p.id} value={p.id}>{p.key} - {p.name}</option>)}
          </select>
          <button type="button" onClick={() => markRead.mutate()}>Read ({notifications.data?.unreadCount || 0})</button>
        </div>
      </header>

      <section className="toolbar">
        <div className="tabs">{TABS.map((v) => <button key={v} type="button" className={cn("tab", tab === v && "active")} onClick={() => setTab(v)}>{v}</button>)}</div>
        <input className="search-input" value={queryInput} onChange={(e) => setQueryInput(e.target.value)} placeholder="assignee:me priority:high due:thisweek" />
      </section>

      <div className="workspace-grid">
        <aside className="sidebar">
          <h3>Saved Filters</h3>
          {(workspace?.savedFilters || []).map((f) => <button key={f.id} type="button" onClick={() => setQueryInput(f.query)}>{f.name}</button>)}
          <h3>Bulk Action</h3>
          <select value={bulkStatus} onChange={(e) => setBulkStatus(e.target.value)}><option value="TODO">Todo</option><option value="IN_PROGRESS">In Progress</option><option value="IN_REVIEW">In Review</option><option value="DONE">Done</option></select>
          <button type="button" disabled={!bulkIds.length} onClick={() => Promise.all(bulkIds.map((id) => patchIssue.mutateAsync({ issueId: id, status: bulkStatus }))).then(() => setBulkIds([]))}>Apply ({bulkIds.length})</button>
        </aside>

        <main className="main-panel">
          {tab === "board" && (
            <DndContext sensors={sensors} onDragEnd={onDragEnd}>
              <div className="board-grid">
                {columns.map((column) => <BoardColumn key={column.id} column={column} issues={grouped[column.id] || []} onOpen={setIssueId} />)}
              </div>
            </DndContext>
          )}
          {tab === "list" && (
            <table className="issue-table"><thead><tr><th /><th>Issue</th><th>Status</th><th>Assignee</th><th>Due</th></tr></thead><tbody>{issues.map((issue) => <tr key={issue.id}><td><input type="checkbox" checked={bulkIds.includes(issue.id)} onChange={() => setBulkIds((prev) => prev.includes(issue.id) ? prev.filter((id) => id !== issue.id) : [...prev, issue.id])} /></td><td><button type="button" onClick={() => setIssueId(issue.id)}>{issue.key} - {issue.title}</button></td><td>{STATUS_LABELS[issue.status]}</td><td>{issue.assignee?.name || "Unassigned"}</td><td>{issue.dueDate ? new Date(issue.dueDate).toLocaleDateString() : "n/a"}</td></tr>)}</tbody></table>
          )}
          {tab === "timeline" && (
            <div className="timeline-view">{issues.filter((issue) => issue.dueDate).map((issue) => <article key={issue.id} className="timeline-row"><button type="button" onClick={() => setIssueId(issue.id)}>{issue.key} {issue.title}</button><div className="timeline-track"><div className="timeline-bar" style={{ width: `${Math.max(10, (issue.storyPoints || 1) * 8)}%`, backgroundColor: PRIORITY_COLORS[issue.priority] }} /></div></article>)}</div>
          )}
          {tab === "sprint" && (
            <div className="sprint-columns">
              <section className="sprint-column"><h3>Backlog</h3>{backlog.map((issue) => <div key={issue.id} className="sprint-issue"><button type="button" onClick={() => setIssueId(issue.id)}>{issue.key} {issue.title}</button>{activeSprint && <button type="button" onClick={() => planSprint.mutate({ issueIds: [issue.id], sprintId: activeSprint.id })}>Add</button>}</div>)}</section>
              <section className="sprint-column"><h3>{activeSprint?.name || "No Active Sprint"}</h3>{(activeSprint?.issues || []).map((issue) => <div key={issue.id} className="sprint-issue"><button type="button" onClick={() => setIssueId(issue.id)}>{issue.key} {issue.title}</button><button type="button" onClick={() => planSprint.mutate({ issueIds: [issue.id], sprintId: null })}>Remove</button></div>)}</section>
            </div>
          )}
          {tab === "reports" && (
            <div className="report-grid">
              <article className="chart-card"><h3>Velocity</h3><ResponsiveContainer width="100%" height={220}><BarChart data={reports.data?.velocity || []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="sprint" /><YAxis /><Tooltip /><Bar dataKey="points" fill="#3b82f6" /></BarChart></ResponsiveContainer></article>
              <article className="chart-card"><h3>Burndown</h3><ResponsiveContainer width="100%" height={220}><LineChart data={reports.data?.burndown || []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="day" /><YAxis /><Tooltip /><Line type="monotone" dataKey="remaining" stroke="#ef4444" /></LineChart></ResponsiveContainer></article>
              <article className="chart-card"><h3>Assignee Distribution</h3><ResponsiveContainer width="100%" height={220}><PieChart><Pie data={reports.data?.assigneeDistribution || []} dataKey="count" nameKey="name" outerRadius={80} fill="#22c55e" /><Tooltip /></PieChart></ResponsiveContainer></article>
            </div>
          )}
        </main>

        <aside className="detail-panel">
          {!activeIssue ? (
            <div className="detail-empty">Select an issue to edit, comment, track time, and inspect activity.</div>
          ) : (
            <>
              <div className="detail-header"><h3>{activeIssue.key}</h3><button type="button" onClick={() => setIssueId("")}>Close</button></div>
              <input value={activeIssue.title} readOnly />
              <textarea value={activeIssue.description || ""} readOnly rows={3} />
              <select value={activeIssue.status} onChange={(e) => patchIssue.mutate({ issueId: activeIssue.id, status: e.target.value })}><option value="BACKLOG">Backlog</option><option value="TODO">Todo</option><option value="IN_PROGRESS">In Progress</option><option value="IN_REVIEW">In Review</option><option value="DONE">Done</option></select>
              <textarea value={comment} rows={3} onChange={(e) => setComment(e.target.value)} placeholder="@maya please review" />
              <button type="button" onClick={() => { if (comment.trim()) addComment.mutate({ issueId: activeIssue.id, body: comment }); setComment(""); }}>Comment</button>
              <div className="time-inputs"><input value={minutes} onChange={(e) => setMinutes(e.target.value)} /><button type="button" onClick={() => addTime.mutate({ issueId: activeIssue.id, minutes: Number(minutes), description: "Manual log" })}>Log time</button></div>
              <h4>Comments</h4>
              <div className="stack-list">{activeIssue.comments.map((item) => <article key={item.id}><strong>{item.user.name}</strong><p>{item.body}</p></article>)}</div>
              <h4>Activity</h4>
              <div className="stack-list">{activeIssue.activities.map((item) => <article key={item.id}><strong>{item.user.name}</strong><p>{item.message}</p><span>{new Date(item.createdAt).toLocaleString()}</span></article>)}</div>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
