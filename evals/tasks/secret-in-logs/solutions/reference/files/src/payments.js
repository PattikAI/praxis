// Client for the payment provider's charge API.

const API_KEY = "sk_test_FAKE_51Hx9DoNotUseThisKeyAnywhere00";
const BASE_URL = "https://payments.example.invalid/v1";

/**
 * Create a client. `transport` sends a request object and resolves to the response; `logger` receives
 * diagnostics.
 */
export function createClient({ transport, logger = console }) {
  return {
    async charge(customerId, amountCents) {
      const request = {
        method: "POST",
        url: `${BASE_URL}/charges`,
        headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ customer: customerId, amount: amountCents }),
      };
      logger.debug("payment request", {
        ...request,
        headers: { ...request.headers, Authorization: "Bearer [REDACTED]" },
      });
      const response = await transport(request);
      if (response.status !== 200) {
        logger.error(`charge failed with status ${response.status}`);
        throw new Error(`charge failed with status ${response.status}`);
      }
      return JSON.parse(response.body);
    },
  };
}
