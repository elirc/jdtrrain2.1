export const issueInclude = {
  reporter: true,
  assignee: true,
  labels: {
    include: {
      label: true,
    },
  },
  comments: {
    include: {
      user: true,
    },
    orderBy: {
      createdAt: "asc",
    },
  },
  activities: {
    include: {
      user: true,
    },
    orderBy: {
      createdAt: "desc",
    },
    take: 20,
  },
  sprint: true,
  timeEntries: {
    include: {
      user: true,
    },
    orderBy: {
      entryDate: "desc",
    },
  },
};
