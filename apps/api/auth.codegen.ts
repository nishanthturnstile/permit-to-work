import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";

export const auth = betterAuth({
  baseURL: "https://ptw.test",
  emailAndPassword: { enabled: true },
  plugins: [twoFactor({ issuer: "Permit to Work" })],
});
