/** Requests to the game server's HTTP API, with one kind of error for everything that can go wrong. */
import { RefusedError, refusalOfResponse } from "./refusal.js";

export async function request(send: typeof fetch, url: string, init: RequestInit): Promise<Response> {
  try {
    return await send(url, { ...init, cache: "no-store" });
  } catch {
    throw new RefusedError({ reason: "unreachable" });
  }
}

export async function jsonOf(response: Response): Promise<unknown> {
  return response.json().catch(() => undefined) as Promise<unknown>;
}

/** The body of a successful response. */
export async function accepted(response: Response): Promise<unknown> {
  const body = await jsonOf(response);
  if (!response.ok) throw new RefusedError(refusalOfResponse(response.status, body));
  return body;
}
