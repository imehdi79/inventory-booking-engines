export interface LogContext {
  requestId?: string;
  orgId?: string;
  userId?: string;
}

let provider: () => LogContext = () => ({});

/** Registered by TenancyModule (server-kit can't import tenancy): returns the ids of the request in flight. */
export function setLogContextProvider(fn: () => LogContext): void {
  provider = fn;
}

export function getLogContext(): LogContext {
  try {
    return provider();
  } catch {
    return {};
  }
}
