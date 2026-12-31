/** Payments where no real money moves: the built-in mock checkout and Cashfree with sandbox keys. Admin never counts them as sales. */
export const TEST_PROVIDERS = ["mock", "cashfree_test"];

export const isTestProvider = (provider: string | null | undefined) => TEST_PROVIDERS.includes(provider ?? "");
