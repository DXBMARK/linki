import { useEffect, useState } from "react";
import { linkiFetch } from "@/lib/app-path";
import films from "@/lib/guide-films.json";

export interface GuideFilm { id: string; group: string; title: string; about: string; href: string; opens: string; page: string; seconds: number; steps: [number, string][] }
export const GUIDE_FILMS = films as unknown as GuideFilm[];
export const watchTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

let known: Promise<string[] | null> | null = null;
/** The films this server really has. Empty until it answers. `failed` is told only to the page of the films. */
export function useGuides(onFailure?: () => void): GuideFilm[] {
  const [available, setAvailable] = useState<string[]>([]);
  useEffect(() => {
    let shown = true;
    known ??= linkiFetch("/api/guides", { cache: "no-store" }).then(async res => res.ok ? (await res.json()).available as string[] : null).catch(() => null);
    void known.then(names => { if (!names) known = null; if (!shown) return; if (names) setAvailable(names); else onFailure?.(); });
    return () => { shown = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- asked once
  }, []);
  return GUIDE_FILMS.filter(f => available.includes(f.id));
}
