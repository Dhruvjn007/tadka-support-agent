// Turns facts about a refund request into hints for the owner. It decides nothing, and customers never see it.
// The wording states what was found. It never says or suggests that someone is cheating.

const HOUR = 60 * 60 * 1000;
const SURE = 0.7; // below this the model's opinion does not count
const HIGH = 50;
const MEDIUM = 25;

const photoSignals = (report, reason) => {
  if (report.confidence < SURE) return [];
  if (!report.shows_food) return [[30, "No food can be seen in the photo"]];
  const found = [];
  // When a dish is missing or wrong, a photo of something else is what you would expect.
  if (["bad_quality", "damaged"].includes(reason) && report.dish_match === "no") {
    found.push([30, "The food looks different from the dish in the request"]);
  }
  if (reason === "wrong_item" && report.problem_visible === "no") found.push([25, "The photo seems to show the dish that was ordered"]);
  if (reason === "damaged" && report.problem_visible === "no") found.push([25, "No damage can be seen in the photo"]);
  if (reason === "bad_quality" && report.problem_visible === "no") {
    found.push([0, "The problem cannot be seen. Cold food or a bad taste never shows in a photo"]);
  }
  if (report.problem_visible === "yes") found.push([0, "The photo shows the problem described"]);
  if (report.edited === "yes") found.push([25, "Parts of the photo may have been edited"]);
  if (report.of_a_screen === "yes") found.push([25, "It looks like a photo of a screen or a screenshot"]);
  return found;
};

// A next step for the owner, from the same rules. It never suggests rejecting: that needs a person's judgement.
export const suggest = ({ reason, level, report }) => {
  if (!level) return undefined;
  if (level === "high") return "Go through the points below before you decide. If they do not settle it, ask the customer through support.";
  if (level === "medium") return "Compare the photo and the points below with what you sent out.";
  if (reason === "not_received") return "There is no photo to go by. Check with whoever delivered it.";
  if (level === "low" && report?.problem_visible === "yes") return "The photo supports the request. Approving looks reasonable.";
  return "Nothing speaks against the request, but the photo does not prove it either.";
};

export const assess = ({ reason, orderedAt, deliveredAt, requestedAt, takenAt = [], sameAs, onMenu, otherRequests = 0, report }) => {
  const found = [];
  if (sameAs) {
    const whose = sameAs === "same" ? "this customer's earlier request for another order" : "a request from another account";
    found.push([50, `A very similar photo was used in ${whose}`]);
  }
  if (onMenu) found.push([50, "The photo looks the same as a picture on the menu"]);
  // Half a day of tolerance, because camera clocks and time zones can be wrong.
  if (takenAt.some((time) => time && time < orderedAt - 12 * HOUR)) {
    found.push([30, "The camera's date is before the order was placed. Camera clocks can be wrong"]);
  }
  if (report) found.push(...photoSignals(report, reason));
  if (otherRequests >= 3) found.push([otherRequests >= 6 ? 30 : 15, `${otherRequests} other refund requests in 30 days`]);
  if (deliveredAt && requestedAt - deliveredAt > 12 * HOUR) {
    found.push([10, `Sent ${Math.floor((requestedAt - deliveredAt) / HOUR)} hours after delivery`]);
  }

  const points = found.reduce((sum, [value]) => sum + value, 0);
  const unclear = report && (report.confidence < SURE || (report.dish_match === "unsure" && report.problem_visible === "unsure"));
  if (unclear) found.push([0, "The photo is not clear enough to judge"]);
  const level = points >= HIGH ? "high" : points >= MEDIUM ? "medium" : unclear ? "unclear" : "low";
  return { level, points, reasons: found.sort((a, b) => b[0] - a[0]).map(([, text]) => text) };
};
