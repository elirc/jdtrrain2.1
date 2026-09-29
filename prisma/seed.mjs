import {
  ActivityType,
  IntegrationType,
  IssuePriority,
  IssueStatus,
  NotificationType,
  PrismaClient,
  Role,
  SprintState,
} from "@prisma/client";

const prisma = new PrismaClient();

function daysFromNow(delta) {
  const d = new Date();
  d.setDate(d.getDate() + delta);
  return d;
}

async function resetDb() {
  await prisma.issueLabel.deleteMany();
  await prisma.timeEntry.deleteMany();
  await prisma.issueComment.deleteMany();
  await prisma.issueActivity.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.savedFilter.deleteMany();
  await prisma.integration.deleteMany();
  await prisma.issue.deleteMany();
  await prisma.boardColumn.deleteMany();
  await prisma.board.deleteMany();
  await prisma.sprint.deleteMany();
  await prisma.project.deleteMany();
  await prisma.label.deleteMany();
  await prisma.workspaceMember.deleteMany();
  await prisma.workspace.deleteMany();
  await prisma.user.deleteMany();
}

async function main() {
  await resetDb();

  const [john, maya, alex, priya] = await Promise.all([
    prisma.user.create({
      data: {
        name: "John Rivera",
        email: "john@novaforge.dev",
        avatarUrl: "https://api.dicebear.com/9.x/adventurer/svg?seed=John",
      },
    }),
    prisma.user.create({
      data: {
        name: "Maya Chen",
        email: "maya@novaforge.dev",
        avatarUrl: "https://api.dicebear.com/9.x/adventurer/svg?seed=Maya",
      },
    }),
    prisma.user.create({
      data: {
        name: "Alex Brooks",
        email: "alex@novaforge.dev",
        avatarUrl: "https://api.dicebear.com/9.x/adventurer/svg?seed=Alex",
      },
    }),
    prisma.user.create({
      data: {
        name: "Priya Singh",
        email: "priya@novaforge.dev",
        avatarUrl: "https://api.dicebear.com/9.x/adventurer/svg?seed=Priya",
      },
    }),
  ]);

  const workspace = await prisma.workspace.create({
    data: {
      name: "NovaForge",
      slug: "novaforge",
    },
  });

  await prisma.workspaceMember.createMany({
    data: [
      { workspaceId: workspace.id, userId: john.id, role: Role.OWNER },
      { workspaceId: workspace.id, userId: maya.id, role: Role.ADMIN },
      { workspaceId: workspace.id, userId: alex.id, role: Role.MEMBER },
      { workspaceId: workspace.id, userId: priya.id, role: Role.VIEWER },
    ],
  });

  const project = await prisma.project.create({
    data: {
      workspaceId: workspace.id,
      name: "Customer Portal 2.0",
      key: "NOVA",
      description:
        "Modernized customer onboarding with audit logs, sprint workflows, and analytics dashboards.",
      issueCounter: 12,
    },
  });

  const board = await prisma.board.create({
    data: {
      projectId: project.id,
      name: "Delivery Board",
    },
  });

  const boardColumns = await Promise.all([
    prisma.boardColumn.create({
      data: {
        boardId: board.id,
        name: "Backlog",
        status: IssueStatus.BACKLOG,
        position: 0,
      },
    }),
    prisma.boardColumn.create({
      data: {
        boardId: board.id,
        name: "Todo",
        status: IssueStatus.TODO,
        position: 1,
      },
    }),
    prisma.boardColumn.create({
      data: {
        boardId: board.id,
        name: "In Progress",
        status: IssueStatus.IN_PROGRESS,
        position: 2,
      },
    }),
    prisma.boardColumn.create({
      data: {
        boardId: board.id,
        name: "In Review",
        status: IssueStatus.IN_REVIEW,
        position: 3,
      },
    }),
    prisma.boardColumn.create({
      data: {
        boardId: board.id,
        name: "Done",
        status: IssueStatus.DONE,
        position: 4,
      },
    }),
  ]);

  const [bugLabel, featureLabel, choreLabel, infraLabel] = await Promise.all([
    prisma.label.create({
      data: {
        workspaceId: workspace.id,
        name: "bug",
        color: "#ef4444",
      },
    }),
    prisma.label.create({
      data: {
        workspaceId: workspace.id,
        name: "feature",
        color: "#22c55e",
      },
    }),
    prisma.label.create({
      data: {
        workspaceId: workspace.id,
        name: "chore",
        color: "#f59e0b",
      },
    }),
    prisma.label.create({
      data: {
        workspaceId: workspace.id,
        name: "infra",
        color: "#3b82f6",
      },
    }),
  ]);

  const activeSprint = await prisma.sprint.create({
    data: {
      projectId: project.id,
      name: "Sprint 18",
      goal: "Ship searchable issue explorer and cycle-time charting",
      state: SprintState.ACTIVE,
      startDate: daysFromNow(-5),
      endDate: daysFromNow(9),
    },
  });

  const nextSprint = await prisma.sprint.create({
    data: {
      projectId: project.id,
      name: "Sprint 19",
      goal: "Finalize webhook automation and role hardening",
      state: SprintState.PLANNED,
      startDate: daysFromNow(10),
      endDate: daysFromNow(24),
    },
  });

  const statuses = [
    IssueStatus.BACKLOG,
    IssueStatus.TODO,
    IssueStatus.IN_PROGRESS,
    IssueStatus.IN_REVIEW,
    IssueStatus.DONE,
  ];

  const titles = [
    "Build sprint burndown API",
    "Enable drag/drop reorder persistence",
    "Add @mention parsing in comments",
    "Implement role middleware chain",
    "Create weekly utilization report",
    "Add GitHub webhook issue linking",
    "Ship in-app notification center",
    "Implement advanced issue query parser",
    "Add optimistic board updates with rollback",
    "Create issue activity diff feed",
    "Add timesheet export endpoint",
    "Improve timeline/gantt rendering",
  ];

  const priorities = [
    IssuePriority.HIGH,
    IssuePriority.MEDIUM,
    IssuePriority.URGENT,
    IssuePriority.HIGH,
    IssuePriority.MEDIUM,
    IssuePriority.HIGH,
    IssuePriority.MEDIUM,
    IssuePriority.HIGH,
    IssuePriority.HIGH,
    IssuePriority.MEDIUM,
    IssuePriority.LOW,
    IssuePriority.MEDIUM,
  ];

  const assignees = [maya, alex, john, maya, alex, john, maya, alex, john, priya, maya, alex];
  const reporters = [john, maya, john, maya, john, maya, john, maya, john, maya, john, maya];

  const issues = [];
  for (let index = 0; index < titles.length; index += 1) {
    const status = statuses[index % statuses.length];
    const column = boardColumns.find((entry) => entry.status === status);
    const sprintId = index < 8 ? activeSprint.id : nextSprint.id;

    const issue = await prisma.issue.create({
      data: {
        workspaceId: workspace.id,
        projectId: project.id,
        sprintId,
        reporterId: reporters[index].id,
        assigneeId: assignees[index].id,
        columnId: column?.id,
        number: index + 1,
        key: `NOVA-${index + 1}`,
        title: titles[index],
        description:
          "Detailed implementation notes live here. Includes acceptance criteria, API impact, and QA checklist.",
        status,
        priority: priorities[index],
        storyPoints: (index % 5) + 1,
        dueDate: daysFromNow(index - 3),
        position: index,
        estimateMin: 120 + index * 15,
        attachments: [
          {
            name: "spec.md",
            url: "https://example.com/spec.md",
          },
        ],
      },
    });

    issues.push(issue);
  }

  await prisma.issueLabel.createMany({
    data: [
      { issueId: issues[0].id, labelId: featureLabel.id },
      { issueId: issues[1].id, labelId: choreLabel.id },
      { issueId: issues[2].id, labelId: bugLabel.id },
      { issueId: issues[3].id, labelId: infraLabel.id },
      { issueId: issues[4].id, labelId: featureLabel.id },
      { issueId: issues[5].id, labelId: infraLabel.id },
      { issueId: issues[6].id, labelId: featureLabel.id },
      { issueId: issues[7].id, labelId: bugLabel.id },
      { issueId: issues[8].id, labelId: choreLabel.id },
      { issueId: issues[9].id, labelId: featureLabel.id },
      { issueId: issues[10].id, labelId: choreLabel.id },
      { issueId: issues[11].id, labelId: infraLabel.id },
    ],
  });

  const comments = [
    {
      issueId: issues[0].id,
      userId: maya.id,
      body: "@alex Can you confirm this covers carry-over issues from previous sprint?",
      mentions: [alex.id],
    },
    {
      issueId: issues[2].id,
      userId: alex.id,
      body: "@john Mention detection now supports multiple users in one comment.",
      mentions: [john.id],
    },
    {
      issueId: issues[8].id,
      userId: john.id,
      body: "Rollback behavior works with API 409 conflicts.",
      mentions: [],
    },
  ];

  for (const comment of comments) {
    await prisma.issueComment.create({ data: comment });
  }

  for (const issue of issues) {
    await prisma.issueActivity.create({
      data: {
        issueId: issue.id,
        userId: issue.reporterId,
        type: ActivityType.CREATED,
        message: `${issue.key} created`,
      },
    });

    if (issue.assigneeId) {
      await prisma.issueActivity.create({
        data: {
          issueId: issue.id,
          userId: issue.reporterId,
          type: ActivityType.ASSIGNED,
          field: "assignee",
          oldValue: null,
          newValue: issue.assigneeId,
          message: `${issue.key} assigned`,
        },
      });
    }
  }

  await prisma.timeEntry.createMany({
    data: [
      {
        workspaceId: workspace.id,
        issueId: issues[0].id,
        userId: maya.id,
        minutes: 120,
        entryDate: daysFromNow(-2),
        description: "Implemented baseline burndown data aggregation",
      },
      {
        workspaceId: workspace.id,
        issueId: issues[1].id,
        userId: alex.id,
        minutes: 90,
        entryDate: daysFromNow(-1),
        description: "Board reorder transaction updates",
      },
      {
        workspaceId: workspace.id,
        issueId: issues[8].id,
        userId: john.id,
        minutes: 75,
        entryDate: daysFromNow(-1),
        description: "Optimistic update rollback handling",
      },
      {
        workspaceId: workspace.id,
        issueId: issues[10].id,
        userId: maya.id,
        minutes: 45,
        entryDate: daysFromNow(-3),
        description: "Timesheet CSV endpoint",
      },
    ],
  });

  await prisma.savedFilter.createMany({
    data: [
      {
        workspaceId: workspace.id,
        userId: john.id,
        name: "My Open Issues",
        query: "assignee:me status:TODO,IN_PROGRESS,IN_REVIEW",
        isShared: true,
      },
      {
        workspaceId: workspace.id,
        userId: maya.id,
        name: "High Priority This Week",
        query: "priority:HIGH,URGENT due:thisweek",
        isShared: true,
      },
      {
        workspaceId: workspace.id,
        userId: alex.id,
        name: "Unplanned Backlog",
        query: "status:BACKLOG sprint:none",
        isShared: false,
      },
    ],
  });

  await prisma.integration.createMany({
    data: [
      {
        workspaceId: workspace.id,
        type: IntegrationType.GITHUB,
        name: "GitHub Webhook",
        config: {
          secret: "dev-secret",
          repo: "novaforge/customer-portal",
        },
      },
      {
        workspaceId: workspace.id,
        type: IntegrationType.SLACK,
        name: "Slack Alerts",
        config: {
          webhookUrl: "",
          channel: "#delivery-alerts",
        },
      },
    ],
  });

  await prisma.notification.createMany({
    data: [
      {
        workspaceId: workspace.id,
        userId: alex.id,
        type: NotificationType.MENTION,
        title: "You were mentioned",
        body: "Maya mentioned you on NOVA-1",
      },
      {
        workspaceId: workspace.id,
        userId: john.id,
        type: NotificationType.MENTION,
        title: "You were mentioned",
        body: "Alex mentioned you on NOVA-3",
      },
      {
        workspaceId: workspace.id,
        userId: maya.id,
        type: NotificationType.ASSIGNED,
        title: "Issue assigned",
        body: "You were assigned NOVA-7",
      },
    ],
  });

  console.log("Seed complete: workspace NovaForge ready.");
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
