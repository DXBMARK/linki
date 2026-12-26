import Imap from "imap";
import { isIP } from "node:net";

export interface MailboxSignIn { host: string; port: number | null; user: string; password: string }

/**
 * The one place where Linki opens a mailbox. The certificate is always checked.
 * This library does not say which server it wants when it opens the connection, and shared hosting then answers with the
 * certificate of the machine instead of the customer's own. So the name is given here. An IP address has none.
 */
export function openMailbox({ host, port, user, password }: MailboxSignIn): Imap {
  const imap = new Imap({
    host, port: port ?? 993, tls: true,
    tlsOptions: { rejectUnauthorized: true, minVersion: "TLSv1.2", ...(isIP(host) ? {} : { servername: host }) },
    user, password, authTimeout: 10_000, connTimeout: 12_000,
  });
  // The callers wait for the first problem only. A later one that nobody listens to would end the whole server.
  imap.on("error", () => {});
  return imap;
}

/** What to tell the owner of a mailbox when its server cannot be used. */
export function mailProblem(err: unknown, host: string, port: number): string {
  const { code, message, cert } = err as { code?: string; message?: string; cert?: { subjectaltname?: string; subject?: { CN?: string } } };
  // A mail server that never answers is told apart from one that refuses the sign-in.
  if (code === "ETIMEDOUT" || /timed? ?out/i.test(message ?? "")) return `${host} did not answer on port ${port}. Check the server name and the port. If both are right, the network of this Linki server does not allow this mail port.`;
  // The sending side passes the same problem on with a code of its own, so the words decide.
  if (code === "ERR_TLS_CERT_ALTNAME_INVALID" || /does not match certificate's altnames/.test(message ?? "")) {
    const names = (cert?.subjectaltname ?? /cert's altnames: (DNS:.+)$/.exec(message ?? "")?.[1])?.replace(/DNS:|IP Address:/g, "") || cert?.subject?.CN;
    return `${host} showed a certificate${names ? ` for ${names}` : " for another name"}. Linki does not sign in to a server it cannot verify. Enter the name on the certificate, or ask the mail provider to put ${host} on it.`;
  }
  // A refused connection to a name with several addresses comes without a message. It must never read as success.
  return message || `${host} did not accept the connection on port ${port}${code ? ` (${code})` : ""}. Check the server name and the port.`;
}
