import { linkiFetch, linkiPath } from "@/lib/app-path";
import type { GetServerSideProps } from "next";
import Head from "next/head";
import Image from "next/image";
import { signIn } from "next-auth/react";
import { useRouter } from "next/router";
import { useEffect, useState } from "react";
import Footer from "@/components/layout/Footer";
import { NEW_PASSWORD_LENGTH } from "@/lib/account-roles";
import { RiLockPasswordLine, RiMailLine, RiKeyLine } from "react-icons/ri";

/** setup: opened with a one-time link. Its code stands behind the # and is sent only when the form is. */
type Mode = "signin" | "signup" | "setup";

/** Without an invite code on the server nobody can sign up, so the page does not offer it. */
export const getServerSideProps: GetServerSideProps<{ signUp: boolean }> = async () => ({ props: { signUp: !!process.env.AUTH_PASSWORD } });

export default function LoginPage({ signUp }: { signUp: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("signin");

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const code = /^#setup=([A-Za-z0-9_-]{20,100})$/.exec(window.location.hash)?.[1];
    if (!code) return;
    window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address is known only in the browser
    setInviteCode(code); setMode("setup");
  }, []);

  function switchMode(next: Mode) {
    setMode(next);
    setError("");
  }

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");

    const res = await signIn("credentials", { email, password, redirect: false });
    setLoading(false);

    if (res?.ok) {
      router.replace("/");
    } else {
      setError("Incorrect email or password.");
    }
  }

  async function handleSignUp(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");

    const res = await linkiFetch("/api/auth/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, inviteCode }),
    });

    const data = await res.json();
    if (!res.ok) {
      setLoading(false);
      setError(data.error ?? "Something went wrong.");
      return;
    }

    // Sign in with what was just typed
    const signInRes = await signIn("credentials", { email, password, redirect: false });
    setLoading(false);

    if (signInRes?.ok) {
      router.replace("/");
    } else {
      switchMode("signin");
      setError("Your account is ready, but signing in did not work. Try it here.");
    }
  }

  return (
    <>
    <Head>
      <title>Sign in — Linki</title>
      <meta name="robots" content="noindex, nofollow" />
    </Head>
    <div className="min-h-screen bg-base-100 flex items-center justify-center">
      <div className="w-full max-w-sm">
        {/* Logo */}
        <div className="flex flex-col items-center gap-3 mb-8">
          <Image src={linkiPath("/logo_linki.png")} alt="Linki" width={40} height={40} className="rounded-xl" />
          <div className="text-center">
            <h1 className="text-base-content font-semibold text-lg">Linki</h1>
            <p className="text-base-content/70 text-sm">
              {mode === "signin" ? "Sign in to continue" : mode === "signup" ? "Create your account" : "Choose the address and password you will sign in with"}
            </p>
          </div>
        </div>

        {/* Tab toggle */}
        {signUp && mode !== "setup" && <div className="flex bg-base-300/50 rounded-lg p-1 mb-4">
          <button
            type="button"
            onClick={() => switchMode("signin")}
            className={`flex-1 py-1.5 text-sm rounded-md transition-colors font-medium ${
              mode === "signin"
                ? "bg-base-200 text-base-content shadow-sm"
                : "text-base-content/70 hover:text-base-content"
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => switchMode("signup")}
            className={`flex-1 py-1.5 text-sm rounded-md transition-colors font-medium ${
              mode === "signup"
                ? "bg-base-200 text-base-content shadow-sm"
                : "text-base-content/70 hover:text-base-content"
            }`}
          >
            Sign up
          </button>
        </div>}

        {/* Form */}
        <form
          onSubmit={mode === "signin" ? handleSignIn : handleSignUp}
          className="bg-base-200 border border-base-300/40 rounded-xl p-6 flex flex-col gap-4"
        >
          {/* Email */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="login-email" className="text-xs text-base-content/70 font-medium uppercase tracking-wider">Email</label>
            <div className="relative">
              <RiMailLine size={15} className="absolute z-10 left-3 top-1/2 -translate-y-1/2 text-base-content/70" />
              <input
                id="login-email"
                type="email"
                autoComplete="username"
                className="input input-sm w-full pl-8 bg-base-300 border-base-300/50 focus:outline-none focus:border-primary/50"
                placeholder="you@example.com"
                value={email}
                onChange={e => setEmail(e.target.value)}
                autoFocus
                required
              />
            </div>
          </div>

          {/* Password */}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="login-password" className="text-xs text-base-content/70 font-medium uppercase tracking-wider">Password</label>
            <div className="relative">
              <RiLockPasswordLine size={15} className="absolute z-10 left-3 top-1/2 -translate-y-1/2 text-base-content/70" />
              <input
                id="login-password"
                type="password"
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                minLength={mode === "setup" ? NEW_PASSWORD_LENGTH : undefined}
                className="input input-sm w-full pl-8 bg-base-300 border-base-300/50 focus:outline-none focus:border-primary/50"
                placeholder={mode === "signin" ? "Your password" : `At least ${mode === "setup" ? NEW_PASSWORD_LENGTH : 8} characters`}
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
              />
            </div>
          </div>

          {/* Invite code — signup only */}
          {mode === "signup" && (
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-base-content/70 font-medium uppercase tracking-wider">Invite code</label>
              <div className="relative">
                <RiKeyLine size={15} className="absolute z-10 left-3 top-1/2 -translate-y-1/2 text-base-content/70" />
                <input
                  type="password"
                  className="input input-sm w-full pl-8 bg-base-300 border-base-300/50 focus:outline-none focus:border-primary/50"
                  placeholder="Ask your admin for the invite code"
                  value={inviteCode}
                  onChange={e => setInviteCode(e.target.value)}
                  required
                />
              </div>
            </div>
          )}

          {mode === "setup" && <p className="text-xs text-base-content/70">This link works once. To replace a forgotten password, enter the address you already use.</p>}
          {error && <p role="alert" className="text-xs text-error">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="btn btn-primary btn-sm w-full"
          >
            {loading
              ? <span className="loading loading-spinner loading-xs" />
              : mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Save and sign in"}
          </button>
        </form>
        <div className="flex justify-center mt-4"><Footer /></div>
      </div>
    </div>
    </>
  );
}
