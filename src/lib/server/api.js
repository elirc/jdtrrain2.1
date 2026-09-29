import { NextResponse } from "next/server";

export function json(data, status = 200) {
  return NextResponse.json(data, { status });
}

export function fail(message, status = 400, details = undefined) {
  return json({ error: message, details }, status);
}

export class ClientError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function createApiHandler(handler, middlewares = []) {
  return async function routeHandler(request, context = {}) {
    const url = new URL(request.url);
    let body = {};

    if (request.method !== "GET" && request.method !== "HEAD") {
      try {
        body = await request.json();
      } catch {
        return fail("Malformed JSON body", 400);
      }
      if (!body || Array.isArray(body) || typeof body !== "object") {
        return fail("JSON body must be an object", 400);
      }
    }

    const ctx = {
      request,
      context,
      url,
      query: Object.fromEntries(url.searchParams.entries()),
      body,
      state: {},
    };

    try {
      for (const middleware of middlewares) {
        const result = await middleware(ctx);
        if (result) {
          return result;
        }
      }

      const output = await handler(ctx);
      if (output instanceof Response) {
        return output;
      }

      return json(output ?? {});
    } catch (error) {
      const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 499 ? error.status : 500;
      const message = status === 500 ? "Request failed" : (error?.message || "Request failed");
      return fail(message, status);
    }
  };
}
