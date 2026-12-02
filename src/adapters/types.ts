/** Any outside service failing. `retryable` means trying again later might work. */
export class ServiceError extends Error {
  retryable: boolean;
  constructor(message: string, retryable: boolean) {
    super(message);
    this.retryable = retryable;
  }
}

/** Sending failed and we can't tell whether the email went out. */
export class SendUnknownError extends Error {}

export interface Ai {
  source: string;
  /** Returns raw text. The pipeline checks it. `problem` is set when asking the AI to repair a bad answer. */
  analyse(message: string, opts: { signal: AbortSignal; problem?: string }): Promise<string>;
}
export interface Alerts { send(a: { id: string; category: string; flags: string[] }): Promise<void> }
export interface Email { send(m: { id: string; to: string; text: string }): Promise<void> }
