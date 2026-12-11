import { Cause, Effect, Logger } from "effect";

const loggers = new Set([Logger.withLeveledConsole(Logger.formatStructured)]);

const plain = (value: unknown): unknown => {
  const squashed = Cause.isCause(value) ? Cause.squash(value) : value;
  return squashed instanceof Error ? Object.assign({ name: squashed.name, message: squashed.message, stack: squashed.stack }, squashed) : squashed;
};

export const loggedError = (what: string, about: Readonly<Record<string, unknown>>): Effect.Effect<void> =>
  Effect.logError(what).pipe(Effect.annotateLogs(Object.fromEntries(Object.entries(about).map(([key, value]) => [key, plain(value)]))), Effect.provideService(Logger.CurrentLoggers, loggers));

export const logError = (what: string, about: Readonly<Record<string, unknown>>): void => Effect.runSync(loggedError(what, about));
