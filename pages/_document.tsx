import { linkiPath } from "@/lib/app-path";
import { Html, Head, Main, NextScript } from "next/document";

export default function Document() {
  return (
    <Html lang="en" data-theme="linki" data-linki-profile={process.env.LINKI_DEPLOYMENT_PROFILE === "internal-operator" ? "internal-operator" : undefined}>
      <Head>
        <meta name="color-scheme" content="light" />
        <meta name="theme-color" content="#f8fafc" />
        <link rel="icon" type="image/x-icon" href={linkiPath("/logo_linki.ico")} />
        <link rel="icon" type="image/png" href={linkiPath("/logo_linki.png")} />
        <link rel="apple-touch-icon" href={linkiPath("/logo_linki.png")} />
      </Head>
      <body className="min-h-screen bg-base-100 text-base-content antialiased">
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
