import { Data, Effect } from "effect";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export type BodyRead =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly status: 400 | 413; readonly error: string };

export class Unreadable extends Data.TaggedError("Unreadable")<{ readonly status: 400 | 413; readonly error: string }> {}

export const carried = (read: BodyRead): Effect.Effect<Record<string, unknown>, Unreadable> => {
  if (!read.ok) return Effect.fail(new Unreadable({ status: read.status, error: read.error }));
  if (!isRecord(read.data)) return Effect.fail(new Unreadable({ status: 400, error: "body must be a JSON object with what the step carries" }));
  if ("by" in read.data || "who" in read.data) return Effect.fail(new Unreadable({ status: 400, error: "the sender comes from sign-in, not from the body" }));
  return Effect.succeed(read.data);
};
