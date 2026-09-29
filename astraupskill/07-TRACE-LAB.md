# 7. Trace lab

Trace this request through the actual PATCH route:

```json
{
  "issueId": "i1",
  "title": "Fix billing export",
  "assigneeId": "u2"
}
```

`createApiHandler` parses the JSON object. `requireUser` and `requireProjectAccess` populate the demo actor and project `p1`; a viewer would stop here with 403. The route reads issue `i1`, confirms its project is `p1`, then sees title and assignee in the body. It trims the title, accepts the nonempty assignee ID, confirms `u2` is a workspace member, compares old values, and builds two activity objects. `$transaction` updates the issue, inserts both activities with `client: tx`, inserts an ASSIGNED notification for `u2`, and returns the changed issue. Only after it resolves does `publish("project:p1", { type: "issue.updated", issueId: "i1" })` run. The response is 200 with `{ issue }`.

Now change the body to include `"assigneeId": []` after the same valid title. Field validation throws a 400 `ClientError` before relation lookup and transaction. The old issue, activity table, notification table, and event list are untouched. Change it to `"assigneeId": null`: the relation clears, the update contains null, and an assignment notification is not created because the new value is null. Omit `assigneeId`: the route does not put that key in `updates`, so the existing assignment remains. Send the current title only: `updates` becomes empty and the route returns the existing issue without activity.

Trace a move with `issueId: "i1"`, `columnId: "c2"`, and `toPosition: 99`. Inside the transaction the route verifies issue project, target column, and project board, loads siblings excluding `i1`, clamps position to `siblings.length`, and writes the normalized order and target status. A missing issue or foreign column throws `ClientError` 404 before order updates. The activity is currently created after the move transaction through the default client; this existing path is outside the PATCH transaction repair and should not be described as one atomic activity boundary.

Trace sprint planning with `issueIds: ["i1", "foreign"]`. The route validates unique strings, resolves the target sprint, then loads both IDs in the transaction. Because the result count is short or a project ID differs, it throws before the update loop. A real database transaction would roll back; the mocked route test asserts no update or activity method was called. `sprintId: null` means move to backlog, while a nonempty ID must belong to the authorized project.

**Exercise 7.** Make a five-row trace table for the PATCH title-plus-assignee request with columns `stage`, `read`, `write`, `side effect`, and `response`. Add rows for invalid array assignee, explicit null clear, and same-value no-op. Mark exactly where each path stops.
