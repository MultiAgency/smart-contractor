// spec/index.md, "Only the Contractor releases the fee of a job whose check passed and which the customer merged, once, before it expires, under a transaction id not used before on the budget"

export interface Shown {
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
}

export interface Call {
  readonly to: string;
  readonly data: string;
  readonly gas: number;
  readonly settles?: boolean;
  readonly shows?: Shown;
}

export interface Signed {
  readonly transaction: string;
  readonly nonce: number;
}

export type Outcome = "done" | "reverted" | "failed" | "pending";

export interface Sender {
  sign(call: Call): Promise<Signed>;
  send(transaction: string): Promise<Outcome>;
}

export interface Lane extends Sender {
  landed(transaction: string): Promise<Outcome>;
}
