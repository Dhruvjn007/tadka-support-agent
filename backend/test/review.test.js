import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { issueAgentToken } from "../middleware/agentAuth.js";
import { suggest } from "../services/refundSignals.js";
import { picture, setup } from "./helpers.js";

let t;
let photo;
before(async () => {
  t = await setup();
  photo = await (await picture("review")).jpeg().toBuffer();
});
after(() => t?.teardown());

const call = (user, method, path, body) =>
  t.request(method, `/agent${path}`, { token: issueAgentToken(user._id).token, body });
const updates = async (user, chatId) => (await call(user, "GET", `/updates?chatId=${chatId}`)).body.data;

// A refund that was asked for in a chat.
const refundInChat = async (user, chatId, lines = [[t.roll, 2]], quantity = 1) => {
  const { order } = await t.order(user, lines);
  await t.request("POST", "/order/status", { as: t.admin, body: { orderId: order._id, status: "Delivered" } });
  const input = {
    orderId: order._id, restaurantId: t.rolls._id, items: t.items([t.roll, quantity]), reason: "bad_quality",
    description: "Cold", chatId, chatSummary: "Says the roll was cold.",
  };
  const action = (await call(user, "POST", "/propose/refund", input)).body.data;
  const form = new FormData();
  form.append("photos", new Blob([photo]), "p.jpg");
  const res = await t.request("POST", `/agent/actions/${action.actionId}/confirm`, { as: user, body: form });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { order, refund: await t.Refund.findOne({ orderId: order._id }) };
};
const decide = (refund, body) => t.request("POST", `/refund/${refund._id}/decide`, { as: t.rollsOwner, body });

test("the owner sees the order, the chat summary and a suggestion; the customer does not", async () => {
  const { order, refund } = await refundInChat(t.asha, "chat-owner", [[t.roll, 2], [t.cake, 1]]);
  for (let i = 0; i < 50 && !(await t.Refund.findById(refund._id)).check.level; i++) await new Promise((r) => setTimeout(r, 100));
  const seen = (await t.request("GET", "/refund/list", { as: t.rollsOwner })).body.data.find((r) => r._id === String(refund._id));
  assert.equal(seen.chatSummary, "Says the roll was cold.");
  assert.match(seen.check.suggestion, /Nothing speaks against/);
  assert.deepEqual(seen.order.items, [{ name: "Roll", quantity: 2, price: 149 }], "not the other restaurant's dishes");
  assert.equal(seen.order.total, 298 + 20, "half of the delivery fee is the other restaurant's");
  assert.ok(new Date(seen.order.placedAt) <= new Date(seen.order.deliveredAt));
  assert.doesNotMatch(JSON.stringify(seen), new RegExp([t.address.phone, t.address.street, t.address.email].join("|")));

  const mine = await t.request("GET", "/refund/mine", { as: t.asha });
  const orders = await call(t.asha, "GET", `/orders/${order._id}`);
  for (const res of [mine, orders]) assert.doesNotMatch(JSON.stringify(res.body), /chatSummary|suggestion|Says the roll/);
});

test("the decision is told in the chat it came from, and nowhere else", async () => {
  const { refund } = await refundInChat(t.asha, "chat-decision");
  assert.deepEqual(await updates(t.asha, "chat-decision"), []);
  await decide(refund, { decision: "approve", amount: 100, note: "Half was eaten" });
  const [update, ...rest] = await updates(t.asha, "chat-decision");
  assert.deepEqual([update.id, update.from, rest.length], [`refund-${refund._id}`, "restaurant", 0]);
  assert.match(update.text, /approved ₹100 of the ₹149 .*Roll x 1 .*store credit.*"Half was eaten"/);
  assert.deepEqual(await updates(t.asha, "chat-other"), []);
  assert.deepEqual(await updates(t.ravi, "chat-decision"), [], "another customer who knows the chat ID");

  const second = await refundInChat(t.asha, "chat-rejected");
  await decide(second.refund, { decision: "reject", note: "Photo shows a full plate" });
  assert.match((await updates(t.asha, "chat-rejected"))[0].text, /did not approve.*"Photo shows a full plate".*talk to a person/);
});

test("checking for updates needs permission and does not fill the audit log", async () => {
  const count = () => mongoose.models.agentAudit.countDocuments({ action: "chat_updates" });
  const before = await count();
  await updates(t.asha, "chat-decision");
  assert.equal(await count(), before);
  const { token } = issueAgentToken(t.asha._id, ["menu:read"]);
  assert.equal((await t.request("GET", "/agent/updates?chatId=chat-decision", { token })).status, 403);
  assert.equal((await t.request("GET", "/agent/updates?chatId=chat-decision", { as: t.asha })).status, 401);
  assert.equal((await call(t.asha, "GET", "/updates")).status, 400);
});

test("a handed-over chat goes back and forth between customer and staff", async () => {
  const escalate = (user, body) => call(user, "POST", "/escalate", { chatId: "chat-staff", ...body });
  const transcript = [{ from: "customer", text: "My order is late" }, { from: "assistant", text: "Shall I pass this on?" }];
  const first = await escalate(t.asha, { summary: "Order is late", transcript });
  assert.equal(first.status, 201);
  assert.equal((await t.request("GET", "/support/open-count", { as: t.admin })).body.count, 1);

  const ticket = async () => (await t.request("GET", "/support/list", { as: t.admin })).body.data.find((x) => x.chatId === "chat-staff");
  const opened = await ticket();
  assert.deepEqual([opened.status, opened.userId.name, opened.transcript], ["open", "Test", transcript]);

  await t.request("POST", "/support/reply", { as: t.admin, body: { id: opened._id, message: "Which order?" } });
  assert.equal((await ticket()).status, "in_progress");
  assert.deepEqual((await updates(t.asha, "chat-staff")).map((u) => [u.from, u.text]), [["support", "Which order?"]]);

  await escalate(t.asha, { summary: "The one from today" });
  await escalate(t.asha, { summary: "AI: customer means today's order", message: "The one from today" });
  assert.deepEqual((await ticket()).replies.map((r) => [r.by, r.message]), [["admin", "Which order?"], ["user", "The one from today"]], "sent twice, kept once");
  assert.equal((await updates(t.asha, "chat-staff")).length, 1, "the customer's own words are not repeated");

  await t.request("POST", "/support/status", { as: t.admin, body: { id: opened._id, status: "resolved" } });
  await escalate(t.asha, { summary: "It still has not come" });
  assert.equal((await ticket()).status, "open", "a finished ticket is opened again");

  assert.equal((await escalate(t.ravi, { summary: "Let me in" })).status, 404, "someone else's chat");
  assert.equal(await t.Ticket.countDocuments({ chatId: "chat-staff" }), 1);
});

test("bad transcripts are refused", async () => {
  for (const transcript of ["text", Array(13).fill({ from: "customer", text: "x" }), [{ from: "admin", text: "x" }], [{ from: "customer" }], [null]]) {
    const res = await call(t.asha, "POST", "/escalate", { chatId: "chat-bad", summary: "x", transcript });
    assert.equal(res.status, 400, JSON.stringify(transcript));
  }
});

test("only admins see the support queue; customers see their own tickets and replies", async () => {
  const { body } = await t.request("POST", "/support/create", { as: t.ravi, body: { subject: "Late", message: "Where is it?" } });
  for (const as of [t.ravi, t.rollsOwner]) assert.equal((await t.request("GET", "/support/open-count", { as })).status, 403);
  assert.deepEqual((await t.request("GET", "/support/list", { as: t.rollsOwner })).body.data, [], "an owner has no business in other people's tickets");
  await t.request("POST", "/support/reply", { as: t.admin, body: { id: body.data._id, message: "On its way" } });
  const mine = (await t.request("GET", "/support/list", { as: t.ravi })).body.data;
  assert.deepEqual(mine.map((x) => x.replies.map((r) => r.message)), [["On its way"]]);
});

test("a suggestion never tells the owner to reject", () => {
  for (const level of ["low", "unclear", "medium", "high"]) {
    for (const reason of ["bad_quality", "not_received", "damaged"]) {
      for (const problem_visible of ["yes", "no", "unsure"]) {
        const text = suggest({ reason, level, report: { problem_visible } });
        assert.ok(text);
        assert.doesNotMatch(text, /reject|decline|fraud|fake|lying/i);
      }
    }
  }
  assert.match(suggest({ reason: "damaged", level: "low", report: { problem_visible: "yes" } }), /Approving looks reasonable/);
  assert.equal(suggest({ reason: "damaged" }), undefined, "not checked yet");
});
