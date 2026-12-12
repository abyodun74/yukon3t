import { beforeEach, describe, expect, it, vi } from "vitest";

// expireCoinCheckoutSession (src/lib/stripe.ts): how Stripe's answers map to expired / already_expired / already_complete /
// not_found / failed. The Stripe SDK is replaced by a fake; nothing reaches Stripe.

const expire = vi.fn<(id: string) => Promise<{ status: string }>>();
const retrieve = vi.fn<(id: string) => Promise<{ status: string }>>();

vi.mock("stripe", () => ({
  default: class FakeStripe {
    checkout = { sessions: { expire: (id: string) => expire(id), retrieve: (id: string) => retrieve(id) } };
  },
}));

class FakeStripeError extends Error {
  constructor(
    public type: string,
    public statusCode: number | undefined,
    message: string,
  ) {
    super(message);
  }
}

const { expireCoinCheckoutSession } = await import("./stripe");

beforeEach(() => {
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
  expire.mockReset();
  retrieve.mockReset();
});

describe("expireCoinCheckoutSession", () => {
  it("is `expired` when Stripe expires the open session now", async () => {
    expire.mockResolvedValue({ status: "expired" });
    expect(await expireCoinCheckoutSession("cs_1")).toBe("expired");
    expect(expire).toHaveBeenCalledWith("cs_1");
    expect(retrieve).not.toHaveBeenCalled();
  });

  it("is `already_expired` when Stripe refuses because the session had already expired", async () => {
    expire.mockRejectedValue(new FakeStripeError("StripeInvalidRequestError", 400, "This Checkout Session is already expired."));
    retrieve.mockResolvedValue({ status: "expired" });
    expect(await expireCoinCheckoutSession("cs_1")).toBe("already_expired");
  });

  it("is `already_complete` when Stripe refuses because the buyer finished Checkout (paid or still paying)", async () => {
    expire.mockRejectedValue(new FakeStripeError("StripeInvalidRequestError", 400, 'Only Checkout Sessions with a status in ["open"] can be expired.'));
    retrieve.mockResolvedValue({ status: "complete" });
    expect(await expireCoinCheckoutSession("cs_1")).toBe("already_complete");
  });

  it("reads the session back after a lost answer too, so an expire that did happen is still recognised", async () => {
    expire.mockRejectedValue(new FakeStripeError("StripeConnectionError", undefined, "socket hang up"));
    retrieve.mockResolvedValue({ status: "expired" });
    expect(await expireCoinCheckoutSession("cs_1")).toBe("already_expired");
  });

  it("is `failed` when the session is still open after an error, or can't be read, or the key is wrong", async () => {
    expire.mockRejectedValue(new FakeStripeError("StripeAPIError", 500, "boom"));
    retrieve.mockResolvedValue({ status: "open" });
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");

    expire.mockRejectedValue(new FakeStripeError("StripeAuthenticationError", 401, "bad key"));
    retrieve.mockRejectedValue(new FakeStripeError("StripeAuthenticationError", 401, "bad key"));
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");

    expire.mockRejectedValue(new FakeStripeError("StripeInvalidRequestError", 404, "No such checkout.session"));
    retrieve.mockRejectedValue(new FakeStripeError("StripeInvalidRequestError", 404, "No such checkout.session"));
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");
  });

  it("is `not_found` only when reading the session back fails with code resource_missing AND HTTP 404", async () => {
    const missing = () => Object.assign(new FakeStripeError("StripeInvalidRequestError", 404, "No such checkout.session: cs_1"), { code: "resource_missing" });
    expire.mockRejectedValue(missing());
    retrieve.mockRejectedValue(missing());
    expect(await expireCoinCheckoutSession("cs_1")).toBe("not_found");

    // resource_missing on the expire call alone is not enough: the read-back decides.
    expire.mockRejectedValue(missing());
    retrieve.mockResolvedValue({ status: "complete" });
    expect(await expireCoinCheckoutSession("cs_1")).toBe("already_complete");

    // The code without the 404, or a 404 without the code, is "failed" (never a guess from a message).
    expire.mockRejectedValue(missing());
    retrieve.mockRejectedValue(Object.assign(new FakeStripeError("StripeInvalidRequestError", 400, "x"), { code: "resource_missing" }));
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");
    retrieve.mockRejectedValue(new FakeStripeError("StripeInvalidRequestError", 404, "No such checkout.session"));
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");
    // A message that merely says "No such" with another code is "failed".
    retrieve.mockRejectedValue(Object.assign(new FakeStripeError("StripeAPIError", 404, "No such checkout.session"), { code: "api_error" }));
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");
  });

  it("maps the REAL stripe-node error (built as the SDK builds it from a 404 response) to `not_found`, and the same class with another code or status to `failed`", async () => {
    // The real error classes from the installed SDK (the module itself is faked above for the client).
    const real = (await vi.importActual<typeof import("stripe")>("stripe")).default;
    const { StripeInvalidRequestError, StripeError } = real.errors;
    // RequestSender copies the HTTP status onto the JSON error body and calls generateV1Error (StripeError.generate).
    const generate = (StripeError as unknown as { generate: (raw: Record<string, unknown>) => Error }).generate;
    const body = (over: Record<string, unknown> = {}) => ({
      type: "invalid_request_error",
      code: "resource_missing",
      param: "session",
      message: "No such checkout.session: 'cs_1'",
      statusCode: 404,
      requestId: "req_test",
      headers: {},
      ...over,
    });

    const generated = generate(body());
    expect(generated).toBeInstanceOf(StripeInvalidRequestError);
    expect(generated).toMatchObject({ code: "resource_missing", statusCode: 404 });
    expire.mockRejectedValue(generate(body()));
    retrieve.mockRejectedValue(generated);
    expect(await expireCoinCheckoutSession("cs_1")).toBe("not_found");

    // Constructed directly through the class, too.
    retrieve.mockRejectedValue(new StripeInvalidRequestError(body() as never));
    expect(await expireCoinCheckoutSession("cs_1")).toBe("not_found");

    // Same class, another code, or another status: "failed".
    retrieve.mockRejectedValue(new StripeInvalidRequestError(body({ code: "parameter_invalid_empty" }) as never));
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");
    retrieve.mockRejectedValue(new StripeInvalidRequestError(body({ statusCode: 400 }) as never));
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");
    retrieve.mockRejectedValue(generate(body({ code: undefined })));
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");
  });

  it("is `already_complete` if Stripe ever answers an expire with a completed session, and `failed` for anything unexpected", async () => {
    expire.mockResolvedValue({ status: "complete" });
    expect(await expireCoinCheckoutSession("cs_1")).toBe("already_complete");
    expire.mockResolvedValue({ status: "open" });
    expect(await expireCoinCheckoutSession("cs_1")).toBe("failed");
  });

  it("never throws, whatever Stripe throws", async () => {
    expire.mockImplementation(() => {
      throw new Error("sync throw");
    });
    retrieve.mockImplementation(() => {
      throw new Error("sync throw");
    });
    await expect(expireCoinCheckoutSession("cs_1")).resolves.toBe("failed");
  });
});
