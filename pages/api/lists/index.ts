import type { NextApiRequest, NextApiResponse } from "next";
import { getDb } from "@/lib/db";
import { randomUUID } from "crypto";
import { z } from "zod";

const createList = z.object({ name: z.string().trim().min(1).max(200), description: z.string().max(4096).nullish() }).strict();
export const config = { api: { bodyParser: { sizeLimit: "64kb" } } };

export default function handler(req: NextApiRequest, res: NextApiResponse) {
  const db = getDb();

  if (req.method === "GET") {
    const lists = db
      .prepare(
        `SELECT l.*, COUNT(lt.target_id) as target_count
         FROM lists l
         LEFT JOIN list_targets lt ON lt.list_id = l.id
         GROUP BY l.id
         ORDER BY l.created_at DESC`
      )
      .all();
    return res.json(lists);
  }

  if (req.method === "POST") {
    const parsed = createList.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: "Invalid list payload" });
    const { name, description } = parsed.data;
    const id = randomUUID();
    db
      .prepare("INSERT INTO lists (id, name, description) VALUES (?, ?, ?)")
      .run(id, name, description ?? null);
    return res.status(201).json(db.prepare("SELECT * FROM lists WHERE id = ?").get(id));
  }

  res.setHeader("Allow", ["GET", "POST"]);
  res.status(405).end();
}
