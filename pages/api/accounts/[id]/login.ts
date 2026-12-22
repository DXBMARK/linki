import type { NextApiRequest, NextApiResponse } from "next";
import { accountOperatorRequest } from "@/lib/linkedin/operator-request";
import { isStoredAccountEmail, parseAccountLoginAction } from "@/lib/linkedin/login-policy";
import { startHeadlessLogin, submitLoginChallenge, awaitLoginApproval } from "@/lib/linkedin/session";
import { createLoginJobs } from "@/lib/login-jobs";

const jobs = createLoginJobs();

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST" && req.method !== "GET") {
    res.setHeader("Allow", "GET, POST");
    return res.status(405).end();
  }
  const operator = await accountOperatorRequest(req, res);
  if (!operator) return;
  const { owner, accountId, email } = operator;

  if (req.method === "GET") {
    if (typeof req.query.job !== "string") return res.status(400).json({ error: "Invalid job" });
    const job = jobs.get(owner, accountId, req.query.job);
    return job ? res.json(job) : res.status(404).json({ error: "Login job not found" });
  }
  const action = parseAccountLoginAction(req.body);
  if (!action) return res.status(400).json({ error: "Invalid login request" });
  if (action.step === "start" && !isStoredAccountEmail(action.email, email)) {
    return res.status(400).json({ error: "Use the email configured for this account" });
  }
  const job = jobs.start(owner, accountId, action.step, async () => {
    switch (action.step) {
      case "start": return startHeadlessLogin(accountId, email.trim(), action.password);
      case "verify": return submitLoginChallenge(accountId, action.code);
      case "await": return awaitLoginApproval(accountId);
    }
  });
  if (job.state === "busy") return res.status(409).json({ error: "Another login is running" });
  if (job.state === "no-challenge") return res.status(409).json({ error: "No login challenge in progress" });
  return res.status(202).json(job);
}
