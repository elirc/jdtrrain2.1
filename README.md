# Team Project Management Platform (Jira/Linear-style)

Full-stack JavaScript project management platform built with Next.js App Router, Prisma, SQLite, React Query, dnd-kit, and Recharts.

## Features

- Workspaces, members, and role-based access (`OWNER`, `ADMIN`, `MEMBER`, `VIEWER`)
- Projects and Kanban board with drag-and-drop issue movement
- Issues with assignee, status, priority, comments, activity feed, labels, story points, due dates, and time logging
- Sprint planning endpoints and sprint assignment/removal workflows
- Saved filters + advanced query syntax (`assignee:me priority:high due:thisweek`)
- In-app notifications and mention-triggered alerts
- Reports: velocity, burndown, distribution charts
- SSE endpoint for real-time board refresh events
- Integrations scaffold: Slack + GitHub webhook issue linking

## Stack

- Next.js 16 (App Router, JS)
- Prisma + SQLite
- React Query
- dnd-kit
- Recharts

## Setup

```bash
corepack pnpm install
corepack pnpm exec prisma generate
corepack pnpm exec prisma db push
corepack pnpm run db:seed
corepack pnpm dev
```

Open `http://localhost:3000`.

## Useful Scripts

- `corepack pnpm dev`
- `corepack pnpm run lint`
- `corepack pnpm run build`
- `corepack pnpm run db:push`
- `corepack pnpm run db:seed`
- `corepack pnpm run db:reset`

## Seeded Demo

Running `db:seed` creates:

- Workspace: `NovaForge`
- Project: `NOVA - Customer Portal 2.0`
- Multiple users, issues, labels, sprints, time entries, filters, notifications, and integrations

## CRUD engineering learning course

Start the [detailed learning course](astraupskill/README.md) for issue validation, scoped relations, transaction clients, regression fixtures and review exercises. The local verification record distinguishes tested handler behavior from database and identity limitations.
