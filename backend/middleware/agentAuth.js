import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import agentAuditModel from "../models/agentAuditModel.js";
import userModel from "../models/userModel.js";

const AUDIENCE = "tadka-agent";
const LIFETIME_SECONDS = 10 * 60;

// There is deliberately no scope for deciding refunds, changing prices or anything in the admin portal.
export const AGENT_SCOPES = [
  "menu:read", "cart:read", "cart:write", "orders:read", "order:cancel", "refund:request", "support:create",
];

// A separate secret, so an agent token is worthless on every normal route, and the other way round.
const secret = () => process.env.AGENT_JWT_SECRET;

export const agentEnabled = () => process.env.AGENT_ENABLED !== "false" && Boolean(secret());

export const issueAgentToken = (userId, scopes = AGENT_SCOPES) => ({
  token: jwt.sign({ scopes }, secret(), {
    subject: String(userId), audience: AUDIENCE, expiresIn: LIFETIME_SECONDS, jwtid: crypto.randomUUID(),
  }),
  expiresIn: LIFETIME_SECONDS,
});

export const agentAuth = async (req, res, next) => {
  if (!agentEnabled()) {
    return res.status(503).json({ success: false, message: "The assistant is switched off" });
  }
  const token = req.headers.authorization?.replace(/^Bearer /i, "");
  let claims;
  try {
    claims = jwt.verify(token, secret(), { audience: AUDIENCE, algorithms: ["HS256"] });
  } catch {
    return res.status(401).json({ success: false, message: "The assistant's access has expired" });
  }
  try {
    const user = await userModel.findById(claims.sub);
    if (!user || user.active === false) {
      return res.status(403).json({ success: false, message: "Account is inactive" });
    }
    req.user = { id: String(user._id), name: user.name };
    req.agent = { tokenId: claims.jti, scopes: claims.scopes || [] };
    next();
  } catch (error) {
    console.error(error);
    res.status(500).json({ success: false, message: "Error" });
  }
};

export const writeAudit = (entry) =>
  agentAuditModel.create(entry).catch((error) => console.error("Audit entry was not saved:", error.message));

// Checks the permission, and records the call with its result, refused calls included.
// "quiet" is for a check that an open chat repeats all the time: it is recorded only if it fails.
export const agentAction = (action, scope, { quiet = false } = {}) => (req, res, next) => {
  res.on("finish", () => {
    if (quiet && res.statusCode < 400) return;
    writeAudit({
      userId: req.user.id,
      tokenId: req.agent.tokenId,
      by: "agent",
      action,
      details: { ...req.params, ...req.query, ...req.body },
      status: res.statusCode,
    });
  });
  if (scope && !req.agent.scopes.includes(scope)) {
    return res.status(403).json({ success: false, message: "The assistant is not allowed to do this" });
  }
  next();
};
