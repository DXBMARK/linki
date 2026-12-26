import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useRef, useState } from "react";
import { linkiPath } from "@/lib/app-path";
import { useGuides, watchTime, type GuideFilm } from "@/lib/use-guides";

/** How far each film was watched, kept in this browser only. */
type Watched = Record<string, { at?: number; most?: number; done?: boolean }>;
const STORE = "linki-guides";
const read = (): Watched => { try { return JSON.parse(localStorage.getItem(STORE) ?? "{}") as Watched; } catch { return {}; } };
const keep = (watched: Watched) => { try { localStorage.setItem(STORE, JSON.stringify(watched)); } catch { /* private window: nothing is remembered */ } };

function Film({ film, watched, onWatch }: { film: GuideFilm; watched: Watched; onWatch: (id: string, at: number, length: number) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [step, setStep] = useState(-1);
  const [broken, setBroken] = useState(false);
  const resume = useRef(watched[film.id]);
  const jump = (at: number) => { const v = video.current; if (!v) return; v.currentTime = at + 0.05; void v.play().catch(() => {}); };
  return (
    <div className="min-w-0">
      <div className="rounded-xl overflow-hidden bg-base-300">
        <video ref={video} controls playsInline preload="metadata" className="block w-full aspect-video" aria-label={film.title}
          src={linkiPath(`/api/guides/${film.id}.mp4`)} poster={linkiPath(`/api/guides/${film.id}.jpg`)}
          onError={() => setBroken(true)}
          onLoadedMetadata={event => { const last = resume.current; if (last?.at && !last.done && last.at < event.currentTarget.duration - 3) event.currentTarget.currentTime = last.at; }}
          onTimeUpdate={event => {
            const { currentTime: at, duration } = event.currentTarget;
            if (!duration || !at) return;
            setStep(film.steps.findLastIndex(([from]) => from <= at)); onWatch(film.id, at, duration);
          }} />
      </div>
      {broken && <p role="alert" className="mt-3 text-sm text-error">This film could not be loaded. Reload the page to try again.</p>}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 mt-3.5"><h2 className="text-lg font-semibold">{film.title}</h2><Link className="link link-primary text-sm font-medium" href={film.href}>Open {film.opens}</Link></div>
      <p className="text-base-content/70">{film.about}</p>
      <ol className="mt-4 lg:columns-2 gap-5" aria-label="Steps in this film">
        {film.steps.map(([at, text], i) => (
          <li key={at} className="break-inside-avoid">
            <button type="button" onClick={() => jump(at)} aria-current={i === step ? "step" : undefined}
              className={`grid grid-cols-[2.75rem_1fr] w-full text-left text-sm rounded-lg px-2.5 py-2 ${i === step ? "bg-primary/10 text-base-content font-medium" : "text-base-content/70 hover:bg-base-200 hover:text-base-content"}`}>
              <span className={`tabular-nums ${i === step ? "text-primary" : ""}`}>{watchTime(at)}</span><span>{text}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function GuidesPage() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const films = useGuides(() => setFailed(true));
  const [watched, setWatched] = useState<Watched>({});
  // eslint-disable-next-line react-hooks/set-state-in-effect -- only the browser knows it
  useEffect(() => setWatched(read()), []);
  const wanted = typeof router.query.film === "string" ? router.query.film : null;
  const film = films.find(f => f.id === wanted) ?? films[0];
  const groups = [...new Set(films.map(f => f.group))];
  function onWatch(id: string, at: number, length: number) {
    setWatched(all => {
      const before = all[id] ?? {}, most = Math.max(before.most ?? 0, 100 * at / length);
      const next = { ...all, [id]: { at, most, done: before.done || most > 95 } };
      keep(next);
      return next;
    });
  }
  return (
    <>
      <Head><title>Video guides — Linki</title><meta name="robots" content="noindex, nofollow" /></Head>
      <div className="max-w-6xl">
        <h1 className="text-xl font-semibold">Video guides</h1>
        <p className="text-sm text-base-content/70 mt-0.5">Short films about your own Linki. Choose a step to jump to it.</p>
        {failed && <p role="alert" className="mt-6 text-sm">The films could not be listed. Reload the page to try again.</p>}
        {!failed && !film && <p className="mt-6 text-sm text-base-content/70">No films are on this server yet.</p>}
        {film && (
          <div className="grid gap-7 xl:grid-cols-[minmax(0,1fr)_21rem] items-start mt-5">
            <Film key={film.id} film={film} watched={watched} onWatch={onWatch} />
            <nav aria-label="Films">
              {groups.map(group => (
                <section key={group} className="mb-4">
                  <h3 className="text-sm font-semibold px-2.5 mb-1">{group}</h3>
                  <ul>{films.filter(f => f.group === group).map(f => {
                    const seen = watched[f.id], now = f.id === film.id, part = Math.round(seen?.most ?? 0);
                    return (
                      <li key={f.id}>
                        <Link href={`/guides?film=${f.id}`} replace scroll aria-current={now ? "true" : undefined}
                          className={`grid grid-cols-[1.25rem_1fr_auto] gap-2.5 items-center min-h-10 px-2.5 py-2 rounded-lg text-sm ${now ? "bg-primary/10 font-medium" : "hover:bg-base-200"}`}>
                          <span aria-hidden className={`size-4.5 rounded-full grid place-items-center ${seen?.done ? "bg-success text-success-content text-[11px]" : ""}`}
                            style={seen?.done ? undefined : { background: `conic-gradient(var(--color-primary) ${part}%, var(--color-base-300) 0)` }}>
                            {seen?.done ? "✓" : <span className={`size-3 rounded-full ${now ? "bg-[#e7ecfb]" : "bg-base-100"}`} />}
                          </span>
                          <span>{f.title}<span className="sr-only">{seen?.done ? ", watched" : part ? `, ${part} per cent watched` : ""}</span></span>
                          <span className="text-[13px] text-base-content/70 font-normal tabular-nums">{watchTime(f.seconds)}</span>
                        </Link>
                      </li>
                    );
                  })}</ul>
                </section>
              ))}
            </nav>
          </div>
        )}
      </div>
    </>
  );
}
