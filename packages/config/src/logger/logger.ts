import { type Logger, pino } from "pino";

export type { Logger };

export function createLogger(level: string, pretty = false): Logger {
  return pino({
    level,
    base: { service: "clyra" },
    redact: ["req.headers.authorization", "req.headers.cookie", "*.password", "*.secret"],
    ...(pretty ? { transport: { target: "pino-pretty", options: { colorize: true } } } : {}),
  });
}
