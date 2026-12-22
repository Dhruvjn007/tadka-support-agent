const WINDOW_MS = 24 * 60 * 60 * 1000; // same as the API, which has the final say

export const REASONS = {
  missing_item: "A dish was missing",
  wrong_item: "I got the wrong dish",
  bad_quality: "The food was bad or cold",
  damaged: "The food was spilled or damaged",
  not_received: "The order never arrived",
};

// The parts of an order (one per restaurant) that can still be claimed, with the dishes left to claim.
export const claimableParts = (order, refunds) => {
  if (!order.payment) return [];
  return (order.subOrders || [])
    .filter((part) => part.deliveredAt && Date.now() - new Date(part.deliveredAt).getTime() < WINDOW_MS)
    .map((part) => {
      const own = refunds.filter((r) => r.orderId === order._id && r.restaurantId === part.restaurantId);
      const claimed = (foodId) =>
        own.flatMap((r) => r.items).filter((i) => i.foodId === foodId).reduce((sum, i) => sum + i.quantity, 0);
      return {
        restaurantId: part.restaurantId,
        waiting: own.some((r) => r.status === "pending"),
        untouched: own.length === 0,
        items: part.items
          .map((item) => ({ ...item, quantity: item.quantity - claimed(item.foodId) }))
          .filter((item) => item.quantity > 0),
      };
    })
    .filter((part) => !part.waiting && part.items.length);
};
