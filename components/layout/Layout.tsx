import { ReactNode, useCallback, useEffect } from "react";
import { useRouter } from "next/router";
import { useServerMode } from "@/lib/use-linkedin-automation";
import Sidebar from "./Sidebar";
import TourGate from "@/components/onboarding/TourGate";

const NO_LAYOUT_PATHS = ["/login"];

export default function Layout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const mode = useServerMode();
  const pilot = mode?.pilot === true;
  // Read by the styles: anything marked data-pilot-off disappears.
  useEffect(() => { document.documentElement.toggleAttribute("data-linki-pilot", pilot); }, [pilot]);
  const handleCollapse = useCallback((_c: boolean) => {}, []);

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
      <Sidebar onCollapse={handleCollapse} />
      <main className="ml-13 flex-1 min-w-0 p-6 overflow-y-auto transition-[margin] duration-200">{children}</main>
    </div>
  );
}
