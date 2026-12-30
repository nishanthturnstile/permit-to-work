import { Type } from "typebox";

export const problemSchema = Type.Object({
  type: Type.String(),
  title: Type.String(),
  status: Type.Integer(),
  code: Type.String(),
});

export const problemResponse = {
  content: { "application/problem+json": { schema: problemSchema } },
};

export class Problem extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, title: string) {
    super(title);
    this.status = status;
    this.code = code;
  }
}

export function unavailable() {
  return new Problem(503, "SERVER_UNAVAILABLE", "Plant server is not ready");
}

export function requireOrigin(origin: string | undefined, expected: string) {
  if (origin !== expected) throw new Problem(403, "ORIGIN_REQUIRED", "Use the plant server address");
}
