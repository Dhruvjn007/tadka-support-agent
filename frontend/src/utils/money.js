export const DELIVERY_FEE = 40; // rupees, same value as the API

const rupees = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  trailingZeroDisplay: "stripIfInteger",
});

export const formatPrice = (amount) => rupees.format(Number(amount) || 0);
