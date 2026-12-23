import Head from "next/head";
import Link from "next/link";

export default function ErrorPage({ title, text }: { title: string; text: string }) {
  return (
    <>
      <Head><title>{`${title} — Linki`}</title><meta name="robots" content="noindex, nofollow" /></Head>
      <div className="max-w-md mx-auto py-24 text-center">
        <h1 className="text-xl font-semibold">{title}</h1>
        <p className="text-sm text-base-content/70 mt-2">{text}</p>
        <Link href="/" className="inline-flex items-center mt-6 px-4 py-2 rounded-lg text-sm font-medium bg-primary text-primary-content hover:bg-primary/90 transition-colors">Go to the dashboard</Link>
      </div>
    </>
  );
}
