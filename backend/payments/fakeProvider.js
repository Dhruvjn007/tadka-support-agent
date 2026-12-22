// Demo provider: no account, no card details, every payment succeeds.
export const fakeProvider = {
  name: "fake",
  async createCheckout({ successUrl }) {
    return { url: successUrl };
  },
};
