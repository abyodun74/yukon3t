import { beforeEach, describe, expect, it, vi } from "vitest";

// retrieveCoinCheckoutStatus (src/lib/stripe.ts): the read-only session check behind the reconciliation job. The Stripe SDK
// is replaced by a fake; nothing reaches Stripe.

const retrieve = vi.fn<(id: string) => Promise<{ status: string | null; payment_status: string }>>();
const expire = vi.fn();

vi.mock("stripe", () => ({
  default: class FakeStripe {
    checkout = { sessions: { retrieve: (id: string) => retrieve(id), expire: (...a: unknown[]) => expire(...a) } };
  },
}));

class FakeStripeError extends Error {
  constructor(
    public statusCode: number | undefined,
    public code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

const { retrieveCoinCheckoutStatus } = await import("./stripe");

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  retrieve.mockReset();
  expire.mockReset();
});

describe("retrieveCoinCheckoutStatus", () => {
  it("is `paid` only for status complete AND payment_status paid", async () => {
    retrieve.mockResolvedValue({ status: "complete", payment_status: "paid" });
    expect(await retrieveCoinCheckoutStatus("cs_1")).toBe("paid");
    expect(retrieve).toHaveBeenCalledWith("cs_1");
  });

  it("complete but unpaid or no payment required is `unpaid_complete`, never paid", async () => {
    for (const payment_status of ["unpaid", "no_payment_required"]) {
      retrieve.mockResolvedValue({ status: "complete", payment_status });
      expect(await retrieveCoinCheckoutStatus("cs_1"), payment_status).toBe("unpaid_complete");
    }
  });

  it("paid but not complete is not `paid` (open / expired follow the status)", async () => {
    retrieve.mockResolvedValue({ status: "open", payment_status: "paid" });
    expect(await retrieveCoinCheckoutStatus("cs_1")).toBe("open");
    retrieve.mockResolvedValue({ status: "expired", payment_status: "paid" });
    expect(await retrieveCoinCheckoutStatus("cs_1")).toBe("expired");
    retrieve.mockResolvedValue({ status: null, payment_status: "paid" });
    expect(await retrieveCoinCheckoutStatus("cs_1")).toBe("failed");
  });

  it("is `not_found` only for resource_missing AND HTTP 404; any other error is `failed`", async () => {
    retrieve.mockRejectedValue(new FakeStripeError(404, "resource_missing", "No such checkout.session"));
    expect(await retrieveCoinCheckoutStatus("cs_1")).toBe("not_found");
    retrieve.mockRejectedValue(new FakeStripeError(400, "resource_missing", "x"));
    expect(await retrieveCoinCheckoutStatus("cs_1")).toBe("failed");
    retrieve.mockRejectedValue(new FakeStripeError(404, undefined, "resource_missing"));
    expect(await retrieveCoinCheckoutStatus("cs_1")).toBe("failed");
    retrieve.mockRejectedValue(new FakeStripeError(undefined, undefined, "socket hang up"));
    expect(await retrieveCoinCheckoutStatus("cs_1")).toBe("failed");
  });

  it("never expires or changes anything", async () => {
    retrieve.mockResolvedValue({ status: "open", payment_status: "unpaid" });
    await retrieveCoinCheckoutStatus("cs_1");
    expect(expire).not.toHaveBeenCalled();
  });
});
