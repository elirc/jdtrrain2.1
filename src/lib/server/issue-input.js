const invalid = (message) => Object.assign(new Error(message), { status: 400 });

export function parseOptionalDate(value) {
  if (value === null || value === "") return null;
  if (typeof value !== "string" || !value.trim()) throw invalid("Invalid dueDate");
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw invalid("Invalid dueDate");
  return date;
}

export function parseOptionalSafeInt(value, field) {
  if (value === null || value === "") return null;
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && value.trim() === "")) throw invalid(`Invalid ${field}`);
  if (!Number.isSafeInteger(Number(value)) || Number(value) < 0 || Number(value) > 2147483647) throw invalid(`Invalid ${field}`);
  return Number(value);
}

export function boundedInsertAt(value, siblingCount) {
  if (value === undefined) return 0;
  if ((typeof value !== "number" && typeof value !== "string") || (typeof value === "string" && value.trim() === "") || !Number.isSafeInteger(Number(value)) || Number(value) < 0) throw invalid("Invalid position");
  return Math.min(Number(value), siblingCount);
}
