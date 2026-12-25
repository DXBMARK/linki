import nodemailer from "nodemailer";
import Imap from "imap";
import { sendingAllowed, SENDING_OFF } from "../limits.ts";

export interface EmailAccount {
  id: string;
  from_email: string;
  from_name: string | null;
  reply_to?: string | null;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: number; // 0 = STARTTLS, 1 = SSL
  username: string;
  password: string;
}

/** Sends one message and returns its Message-ID. inReplyTo keeps it in the same conversation. */
export async function sendEmail(
  account: EmailAccount,
  to: string,
  subject: string,
  body: string,
  inReplyTo?: string | null
): Promise<string | null> {
  // The last stop before a message leaves, whichever way it was asked for.
  if (!sendingAllowed()) throw new Error(SENDING_OFF);
  const transporter = nodemailer.createTransport({
    host: account.smtp_host,
    port: account.smtp_port,
    secure: account.smtp_secure === 1,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
    auth: {
      user: account.username,
      pass: account.password,
    },
    requireTLS: account.smtp_secure !== 1,
    tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
  });

  const from = account.from_name
    ? `"${account.from_name}" <${account.from_email}>`
    : account.from_email;

  try {
    const { messageId } = await transporter.sendMail({
      from, to, subject, text: body,
      ...(account.reply_to ? { replyTo: account.reply_to } : {}),
      ...(inReplyTo ? { inReplyTo, references: inReplyTo } : {}),
    });
    return messageId ?? null;
  } finally { transporter.close(); }
}

/**
 * Verifies SMTP connectivity — used by the test-connection endpoint.
 * Returns null on success, error message string on failure.
 */
/** A mail server that never answers is told apart from one that refuses the sign-in. */
const problem = (err: unknown, host: string, port: number) => {
  const { code, message } = err as { code?: string; message?: string };
  return code === "ETIMEDOUT" || /timed? ?out/i.test(message ?? "")
    ? `${host} did not answer on port ${port}. Check the server name and the port. If both are right, the network of this Linki server does not allow this mail port.`
    // A refused connection to a name with several addresses comes without a message. It must never read as success.
    : message || `${host} did not accept the connection on port ${port}${code ? ` (${code})` : ""}. Check the server name and the port.`;
};

export async function testSmtpConnection(account: Omit<EmailAccount, "id">): Promise<string | null> {
  try {
    const transporter = nodemailer.createTransport({
      host: account.smtp_host,
      port: account.smtp_port,
      secure: account.smtp_secure === 1,
      auth: { user: account.username, pass: account.password },
      requireTLS: account.smtp_secure !== 1,
    tls: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
    try { await transporter.verify(); return null; }
    finally { transporter.close(); }
  } catch (err) {
    return problem(err, account.smtp_host, account.smtp_port);
  }
}

export interface ImapTestAccount {
  imap_host: string;
  imap_port: number;
  username: string;
  password: string;
  imap_username: string | null;
  imap_password: string | null;
}

/**
 * Verifies IMAP connectivity — connects, authenticates, then disconnects.
 * Returns null on success, error message string on failure.
 */
export async function testImapConnection(account: ImapTestAccount): Promise<string | null> {
  return new Promise((resolve) => {
    const imap = new Imap({
      host: account.imap_host,
      port: account.imap_port,
      tls: true,
      tlsOptions: { rejectUnauthorized: true, minVersion: "TLSv1.2" },
      user: account.imap_username ?? account.username,
      password: account.imap_password ?? account.password,
      authTimeout: 10_000,
      connTimeout: 12_000,
    });

    imap.once("ready", () => {
      try { imap.end(); } catch { /* ignore */ }
      resolve(null);
    });

    // Stays for later errors too: one that nobody listens to would end the whole server.
    imap.on("error", (err: Error) => {
      resolve(problem(err, account.imap_host, account.imap_port));
    });
    // A server may also just hang up. After "ready" this changes nothing.
    for (const over of ["end", "close"]) imap.once(over, () => resolve(problem({}, account.imap_host, account.imap_port)));

    imap.connect();
  });
}
