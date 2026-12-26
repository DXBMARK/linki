import { linkiAuthPath, managementOnlyUi } from "@/lib/app-path";
import "@/styles/globals.css";
import type { AppProps } from "next/app";
import { SessionProvider, useSession } from "next-auth/react";
import { useRouter } from "next/router";
import { useEffect } from "react";
import Layout from "@/components/layout/Layout";
import { Toaster } from "sonner";

const PUBLIC_PATHS = ["/login"];

function AuthGuard({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  const router = useRouter();

  useEffect(() => {
    if (status === "loading") return;
    if (!session && !PUBLIC_PATHS.includes(router.pathname)) {
      router.replace("/login");
    }
  }, [session, status, router]);

  if (status === "loading") {
    return (
      <div className="min-h-screen bg-base-100 flex items-center justify-center">
        <span className="loading loading-spinner loading-sm text-base-content/70" />
      </div>
    );
  }

  if (!session && !PUBLIC_PATHS.includes(router.pathname)) return null;

  return <>{children}</>;
}

export default function App({ Component, pageProps: { session, ...pageProps } }: AppProps) {
  const managementOnly = managementOnlyUi();
  return (
    <SessionProvider session={session} basePath={linkiAuthPath}>
      <AuthGuard>
        <Layout>
          {managementOnly && <p role="status" className="mb-4 rounded-lg border border-base-300 px-3 py-2 text-sm">Internal operator workspace. External account connections, imports and sending are disabled.</p>}
          <Component {...pageProps} />
          {/* At the top: the buttons that go on or send are at the bottom right, and a message must not cover them. */}
          <Toaster theme="light" position="top-center" expand mobileOffset={{ top: 64 }} />
        </Layout>
      </AuthGuard>
    </SessionProvider>
  );
}
