import { NextResponse } from "next/server";

export function json(data, status = 200) {
  return NextResponse.json(data, { status });
}

export function fail(message, status = 400, details = undefined) {
  return json({ error: message, details }, status);
}

export function createApiHandler(handler, middlewares = []) {
  return async function routeHandler(request, context = {}) {
    const url = new URL(request.url);
    let body = {};

    if (request.method !== "GET" && request.method !== "HEAD") {
      try {
        body = await request.json();
      } catch {
        body = {};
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
  };
}
