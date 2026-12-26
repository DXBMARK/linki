import type { NextApiRequest, NextApiResponse } from "next";
import bcrypt from "bcryptjs";
import { getDb } from "@/lib/db";
import { randomUUID } from "crypto";
import { isRateLimited } from "@/lib/rate-limit";
import { accountEmail, isAccountLink, redeemAccountLink } from "@/lib/accounts";
import { NEW_PASSWORD_LENGTH } from "@/lib/account-roles";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).end();

  // Invite code + password are both guessable secrets — throttle attempts per IP.
  if (isRateLimited(req, "signup", 10, 15 * 60 * 1000)) {
    return res.status(429).json({ error: "Too many attempts. Try again later." });
  }

  const { password, inviteCode } = (req.body ?? {}) as { password?: unknown; inviteCode?: unknown };
  const email = accountEmail(req.body?.email);
  if (!email || typeof password !== "string" || !password || typeof inviteCode !== "string" || !inviteCode) {
    return res.status(400).json({ error: "Email, password, and invite code are required." });
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(email)) return res.status(400).json({ error: "Enter a full email address." });

  // A one-time setup link, made on the server with scripts/account-link.mjs.
  const links = getDb();
  if (isAccountLink(links, inviteCode)) {
    if (password.length < NEW_PASSWORD_LENGTH) return res.status(400).json({ error: `Use at least ${NEW_PASSWORD_LENGTH} characters.` });
    const result = redeemAccountLink(links, inviteCode, email, await bcrypt.hash(password, 12));
    if (result === "taken") return res.status(409).json({ error: "This address already has another kind of account here. Use a different one." });
    if (result === "expired") return res.status(403).json({ error: "This link was already used or has expired. Ask for a new one." });
    return res.status(201).json({ ok: true, result });
  }

  const authPassword = process.env.AUTH_PASSWORD;
  if (!authPassword) {
    return res.status(500).json({ error: "AUTH_PASSWORD is not configured on this server." });
  }

  if (inviteCode !== authPassword) {
    return res.status(403).json({ error: "This code is not valid. A setup link works once and for 24 hours." });
  }

  if (password.length < 8) {
    return res.status(400).json({ error: "Password must be at least 8 characters." });
  }

  const db = getDb();
  const existing = db.prepare("SELECT id FROM users WHERE lower(email) = ?").get(email);
  if (existing) {
    return res.status(409).json({ error: "An account with this email already exists." });
  }

  const hash = await bcrypt.hash(password, 10);
  db.prepare("INSERT INTO users (id, email, password_hash) VALUES (?, ?, ?)").run(randomUUID(), email, hash);

  return res.status(201).json({ ok: true });
}
