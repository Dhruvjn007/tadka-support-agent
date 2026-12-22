import mongoose from "mongoose";

// Append-only record of everything done with an agent token, or confirmed after a proposal.
const agentAuditSchema = new mongoose.Schema({
  at: { type: Date, default: Date.now, immutable: true },
  userId: { type: mongoose.Schema.Types.ObjectId, required: true },
  tokenId: { type: String },
  by: { type: String, enum: ["agent", "customer"], required: true },
  action: { type: String, required: true },
  details: { type: Object, default: {} },
  status: { type: Number, required: true },
});
agentAuditSchema.index({ userId: 1, at: -1 });

const refuse = async () => {
  throw new Error("The audit log cannot be changed");
};
for (const operation of [
  "updateOne", "updateMany", "replaceOne", "findOneAndUpdate", "findOneAndReplace",
  "findOneAndDelete", "deleteOne", "deleteMany",
]) {
  agentAuditSchema.pre(operation, refuse);
}
agentAuditSchema.pre("save", async function onlyNew() {
  if (!this.isNew) await refuse();
});

export default mongoose.models.agentAudit || mongoose.model("agentAudit", agentAuditSchema);
