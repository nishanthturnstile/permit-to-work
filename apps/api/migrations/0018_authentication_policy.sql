CREATE TABLE "authentication_policy" (
  "singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
  "mfa_required" boolean NOT NULL,
  CONSTRAINT "one_authentication_policy" CHECK ("singleton" = true)
);
