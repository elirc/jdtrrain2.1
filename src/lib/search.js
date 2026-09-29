const DUE_ALIASES = {
  today: "today",
  overdue: "overdue",
  thisweek: "thisweek",
};

export function parseIssueQuery(query) {
  if (!query || !query.trim()) {
    return {
      tokens: {},
      text: "",
    };
  }

  const parts = query.trim().split(/\s+/);
  const tokens = {};
  const textParts = [];

  for (const part of parts) {
    const separator = part.indexOf(":");
    if (separator === -1) {
      textParts.push(part);
      continue;
    }

    const key = part.slice(0, separator).toLowerCase();
    const value = part.slice(separator + 1);
    if (!value) {
      continue;
    }

    if (!tokens[key]) {
      tokens[key] = [];
    }

    value
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean)
      .forEach((entry) => tokens[key].push(entry));
  }

  return {
    tokens,
    text: textParts.join(" "),
  };
}

export function buildIssueWhereFromQuery(parsedQuery, currentUserId) {
  const where = {};
  const and = [];

  if (parsedQuery.text) {
    and.push({
      OR: [
        { title: { contains: parsedQuery.text, mode: "insensitive" } },
        { description: { contains: parsedQuery.text, mode: "insensitive" } },
        { key: { contains: parsedQuery.text, mode: "insensitive" } },
      ],
    });
  }

  const { tokens } = parsedQuery;

  if (tokens.status?.length) {
    and.push({ status: { in: tokens.status.map((value) => value.toUpperCase()) } });
  }

  if (tokens.priority?.length) {
    and.push({ priority: { in: tokens.priority.map((value) => value.toUpperCase()) } });
  }

  if (tokens.assignee?.length) {
    const assigneeOr = [];
    for (const value of tokens.assignee) {
      const normalized = value.toLowerCase();
      if (normalized === "me") {
        assigneeOr.push({ assigneeId: currentUserId });
      } else if (normalized === "none" || normalized === "unassigned") {
        assigneeOr.push({ assigneeId: null });
      } else {
        assigneeOr.push({ assignee: { name: { contains: value, mode: "insensitive" } } });
      }
    }

    and.push({ OR: assigneeOr });
  }

  if (tokens.label?.length) {
    and.push({
      labels: {
        some: {
          label: {
            name: { in: tokens.label.map((value) => value.toLowerCase()) },
          },
        },
      },
    });
  }

  if (tokens.sprint?.length) {
    const sprintToken = tokens.sprint[0].toLowerCase();
    if (sprintToken === "none") {
      and.push({ sprintId: null });
    }
  }

  if (tokens.due?.length) {
    const dueToken = DUE_ALIASES[tokens.due[0].toLowerCase()];
    const start = new Date();
    start.setHours(0, 0, 0, 0);

    if (dueToken === "today") {
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      and.push({ dueDate: { gte: start, lt: end } });
    }

    if (dueToken === "overdue") {
      and.push({ dueDate: { lt: start } });
      and.push({ status: { not: "DONE" } });
    }

    if (dueToken === "thisweek") {
      const end = new Date(start);
      end.setDate(end.getDate() + 7);
      and.push({ dueDate: { gte: start, lt: end } });
    }
  }

  if (and.length > 0) {
    where.AND = and;
  }

  return where;
}
