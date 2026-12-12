export type Offer = {
  domain: string;
  retailCents: number;
  renewalCents: number;
};
export type Results = { checkoutAvailable: boolean; results: Offer[] };
export const usd = (cents: number) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(
    cents / 100,
  );
