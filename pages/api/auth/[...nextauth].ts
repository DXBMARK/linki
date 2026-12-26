import { linkiBasePath, linkiPath } from "@/lib/app-path";
import { linkiSafeCallback, linkiScopedCookies } from "@/lib/linki-auth-path";
import NextAuth, { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { getDb } from "@/lib/db";
import { accountEmail } from "@/lib/accounts";
import { sessionState } from "@/lib/session";
import { clearAttempts, isRateLimited } from "@/lib/rate-limit";
import { deploymentProfile, evaluationOwner, isEvaluationOwner } from "@/lib/internal-eval-policy";

type UserRow = { id: string; email: string; password_hash: string; session_version: number };

const SIGN_IN_ENDED = "This sign-in has ended";

export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, req) {
        if (!credentials?.email || !credentials?.password) return null;
        const profile = deploymentProfile(process.env.LINKI_DEPLOYMENT_PROFILE);
        if (profile === "invalid") return null;
        const owner = evaluationOwner(process.env.LINKI_EVALUATION_OWNER_ID, process.env.NEXTAUTH_SECRET);
        if (profile !== "normal" && !owner) return null;

        // Ten wrong passwords in a row close this name for a while. The visitor's address is not known here,
        // so one shared counter would let a stranger lock everybody out.
        const attempts = `login:${credentials.email.trim().toLowerCase().slice(0, 254)}`;
        if (isRateLimited(req, attempts, 10, 15 * 60 * 1000)) {
          throw new Error("Too many attempts. Try again later.");
        }

        const db = getDb();
        const user = db
          .prepare("SELECT id, email, password_hash, session_version FROM users WHERE lower(email) = ?")
          .get(accountEmail(credentials.email)) as UserRow | undefined;

        if (!user) return null;
        if (profile !== "normal" && !isEvaluationOwner(user.id, owner)) return null;

        const valid = await bcrypt.compare(credentials.password, user.password_hash);
        if (!valid) return null;
        clearAttempts(req, attempts);

        return { id: user.id, email: user.email, v: user.session_version };
      },
    }),
  ],
  pages: {
    signIn: linkiPath("/login"),
  },
  ...(linkiBasePath ? { cookies: linkiScopedCookies() } : {}),
  callbacks: {
    jwt({ token, user }) {
      if (user) return { ...token, v: (user as { v?: number }).v };
      // NextAuth then clears the cookie, and the page asks for the password.
      if (sessionState(token) === false) throw new Error(SIGN_IN_ENDED);
      return token;
    },
    ...(linkiBasePath ? { redirect: ({ url }: { url: string }) => linkiSafeCallback(url) } : {}),
  },
  session: {
    strategy: "jwt",
  },
  secret: process.env.NEXTAUTH_SECRET,
  logger: {
    // A sign-in that has ended is not a fault of the server, and a page that stays open asks again and again.
    error(code, metadata) { if ((metadata as { message?: string }).message !== SIGN_IN_ENDED) console.error(`[next-auth] ${code}`, metadata); },
  },
};

export default NextAuth(authOptions);
