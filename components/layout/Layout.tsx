import { ReactNode, useEffect } from "react";
import { useRouter } from "next/router";
import { useServerMode } from "@/lib/use-linkedin-automation";
import Footer from "./Footer";
import Sidebar from "./Sidebar";
import TourGate from "@/components/onboarding/TourGate";

const NO_LAYOUT_PATHS = ["/login"];

export default function Layout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const mode = useServerMode(!NO_LAYOUT_PATHS.includes(router.pathname));
  const pilot = mode?.pilot === true;
  // Read by the styles: anything marked data-pilot-off disappears.
  useEffect(() => {
    if (!mode) return;
    for (const [name, off] of [["data-linki-pilot", mode.pilot], ["data-linki-no-sending", !mode.sending], ["data-linki-no-providers", !mode.providers]] as const) document.documentElement.toggleAttribute(name, off);
  }, [mode]);

  if (NO_LAYOUT_PATHS.includes(router.pathname)) {
    return <>{children}</>;
  }

  // ?embed=1 → bare page for iframing (e.g. the dialer's contact panel)
  if (router.query.embed === "1") {
    return <main className="h-screen overflow-y-auto bg-base-100 p-4">{children}</main>;
  }

  return (
    <div className="h-screen overflow-hidden bg-base-100 flex">
      {/* The tours describe campaigns and Apollo, which the pilot does not have. */}
      {mode && !pilot && <TourGate />}
      <Sidebar />
      <main className="ml-13 lg:ml-52 flex-1 min-w-0 flex flex-col overflow-y-auto">
        <div className="flex-[1_0_auto] min-w-0 p-6">{children}</div>
        <div className="px-6"><Footer /></div>
      </main>
    </div>
  );
}
