import crypto from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/lib/crypto";
import type { InvoiceRow } from "@/lib/supabase/mappers";

const TEST_ENCRYPTION_KEY = "a".repeat(64);
const TEST_RZP_KEY_ID = "rzp_test_unit_123456";
const TEST_RZP_SECRET = "test_only_razorpay_secret_value";

interface PaymentRecord {
  invoice_id: string;
  business_id: string;
  razorpay_order_id: string;
  razorpay_payment_id: string;
  amount_paise: number;
  currency: string;
  source: "checkout" | "webhook";
}

interface MockDbState {
  invoices: InvoiceRow[];
  payments: PaymentRecord[];
  rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>;
}

const mockFetchRazorpayPayment = vi.fn();
const mockFetchRazorpayOrder = vi.fn();
const mockSendPaymentConfirmationEmails = vi.fn();
const mockCreateSupabaseAdminClient = vi.fn();

vi.mock("@/lib/razorpay", () => ({
  fetchRazorpayPayment: (...args: unknown[]) => mockFetchRazorpayPayment(...args),
  fetchRazorpayOrder: (...args: unknown[]) => mockFetchRazorpayOrder(...args),
}));

vi.mock("@/lib/payment-receipt", () => ({
  sendPaymentConfirmationEmails: (...args: unknown[]) =>
    mockSendPaymentConfirmationEmails(...args),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseAdminClient: () => mockCreateSupabaseAdminClient(),
}));

import { POST } from "../route";

function signCheckout(orderId: string, paymentId: string, secret = TEST_RZP_SECRET): string {
  return crypto
    .createHmac("sha256", secret)
    .update(`${orderId}|${paymentId}`)
    .digest("hex");
}

function makeInvoice(overrides: Partial<InvoiceRow>): InvoiceRow {
  return {
    id: "inv-1",
    business_id: "biz-1",
    customer_id: "cust-1",
    invoice_number: "INV-0001",
    public_token: "token-1",
    status: "sent",
    issue_date: "2026-12-01",
    due_date: "2026-12-15",
    gst_rate: 18,
    subtotal_paise: 100000,
    gst_paise: 18000,
    total_paise: 118000,
    business_name_snapshot: "Acme Biz",
    business_logo_snapshot: null,
    business_address_snapshot: "Bengaluru",
    business_gstin_snapshot: "",
    business_phone_snapshot: "",
    business_email_snapshot: "owner@example.com",
    notes_snapshot: "",
    terms_snapshot: "",
    customer_name_snapshot: "Customer One",
    customer_email_snapshot: "cust@example.com",
    customer_phone_snapshot: "",
    sent_at: "2026-12-01T10:00:00.000Z",
    paid_at: null,
    reminder_sent_at: null,
    razorpay_order_id: "order_inv_1",
    created_at: "2026-12-01T10:00:00.000Z",
    updated_at: "2026-12-01T10:00:00.000Z",
    ...overrides,
  };
}

function createMockAdmin(state: MockDbState) {
  const encryptedSecret = encryptSecret(TEST_RZP_SECRET, TEST_ENCRYPTION_KEY);

  return {
    from(table: string) {
      if (table === "invoices") {
        return {
          select() {
            return {
              eq(col: string, val: string) {
                return {
                  async maybeSingle() {
                    const row = state.invoices.find(
                      (inv) => col === "public_token" && inv.public_token === val
                    );
                    return { data: row ? { ...row } : null, error: null };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "businesses") {
        return {
          select() {
            return {
              eq(_col: string, val: string) {
                return {
                  async single() {
                    if (val !== "biz-1") {
                      return { data: null, error: { message: "Not found" } };
                    }
                    return {
                      data: {
                        id: "biz-1",
                        razorpay_key_id: TEST_RZP_KEY_ID,
                        razorpay_key_secret_enc: encryptedSecret,
                      },
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      }

      if (table === "payments") {
        return {
          select() {
            return {
              eq(col: string, val: string) {
                return {
                  async maybeSingle() {
                    const row = state.payments.find(
                      (p) => col === "razorpay_payment_id" && p.razorpay_payment_id === val
                    );
                    return {
                      data: row ? { invoice_id: row.invoice_id } : null,
                      error: null,
                    };
                  },
                };
              },
            };
          },
        };
      }

      throw new Error(`Unexpected table in test mock: ${table}`);
    },

    async rpc(fn: string, args: Record<string, unknown>) {
      state.rpcCalls.push({ fn, args });
      if (fn !== "record_razorpay_payment") {
        return { data: null, error: { message: `Unknown RPC ${fn}` } };
      }

      const invoiceId = String(args.p_invoice_id);
      const orderId = String(args.p_razorpay_order_id);
      const paymentId = String(args.p_razorpay_payment_id);
      const invoice = state.invoices.find((inv) => inv.id === invoiceId);
      if (!invoice) {
        return { data: null, error: { message: "Invoice not found" } };
      }

      const existing = state.payments.find((p) => p.razorpay_payment_id === paymentId);
      if (existing) {
        return {
          data: [{ already_recorded: true, invoice_status: invoice.status }],
          error: null,
        };
      }

      state.payments.push({
        invoice_id: invoice.id,
        business_id: invoice.business_id,
        razorpay_order_id: orderId,
        razorpay_payment_id: paymentId,
        amount_paise: Number(args.p_amount_paise),
        currency: String(args.p_currency || "INR"),
        source: (args.p_source as "checkout" | "webhook") ?? "checkout",
      });

      if (invoice.status !== "paid") {
        invoice.status = "paid";
        invoice.paid_at = invoice.paid_at ?? new Date().toISOString();
        invoice.razorpay_order_id = invoice.razorpay_order_id ?? orderId;
      }

      return {
        data: [{ already_recorded: false, invoice_status: "paid" }],
        error: null,
      };
    },
  };
}

async function callVerify(token: string, body: unknown) {
  const req = new Request(`https://example.test/api/public/invoices/${token}/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return POST(req, { params: Promise.resolve({ token }) });
}

describe("POST /api/public/invoices/[token]/verify", () => {
  const originalKey = process.env.APP_ENCRYPTION_KEY;
  let dbState: MockDbState;

  beforeEach(() => {
    process.env.APP_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
    vi.clearAllMocks();

    dbState = {
      invoices: [
        makeInvoice({
          id: "inv-1",
          public_token: "token-1",
          invoice_number: "INV-0001",
          total_paise: 118000,
          razorpay_order_id: "order_inv_1",
        }),
        makeInvoice({
          id: "inv-2",
          public_token: "token-2",
          invoice_number: "INV-0002",
          total_paise: 118000,
          razorpay_order_id: "order_inv_2",
        }),
      ],
      payments: [],
      rpcCalls: [],
    };

    mockCreateSupabaseAdminClient.mockImplementation(() => createMockAdmin(dbState));
    mockSendPaymentConfirmationEmails.mockResolvedValue(undefined);
  });

  afterAll(() => {
    if (originalKey === undefined) {
      delete process.env.APP_ENCRYPTION_KEY;
    } else {
      process.env.APP_ENCRYPTION_KEY = originalKey;
    }
  });

  it("accepts a valid payment tied to the invoice's order ID and marks the invoice paid", async () => {
    const orderId = "order_inv_1";
    const paymentId = "pay_inv_1";
    const signature = signCheckout(orderId, paymentId);

    mockFetchRazorpayPayment.mockResolvedValue({
      id: paymentId,
      order_id: orderId,
      amount: 118000,
      currency: "INR",
      status: "captured",
    });
    mockFetchRazorpayOrder.mockResolvedValue({
      id: orderId,
      amount: 118000,
      currency: "INR",
      receipt: "INV-0001",
      status: "paid",
      notes: {
        invoice_id: "inv-1",
        business_id: "biz-1",
        invoice_number: "INV-0001",
      },
    });

    const res = await callVerify("token-1", {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });
    const json = (await res.json()) as { ok?: boolean; alreadyRecorded?: boolean; status?: string };

    expect(res.status).toBe(200);
    expect(json).toEqual({ ok: true, alreadyRecorded: false, status: "paid" });
    expect(dbState.invoices[0]?.status).toBe("paid");
    expect(dbState.invoices[1]?.status).toBe("sent");
    expect(dbState.rpcCalls).toHaveLength(1);
    expect(dbState.rpcCalls[0]?.args.p_invoice_id).toBe("inv-1");
    expect(mockSendPaymentConfirmationEmails).toHaveBeenCalledTimes(1);
  });

  it("rejects a mismatched order ID from another invoice of the same business", async () => {
    const otherOrderId = "order_inv_2";
    const otherPaymentId = "pay_inv_2";
    const validSignatureForOrder2 = signCheckout(otherOrderId, otherPaymentId);

    const res = await callVerify("token-1", {
      razorpay_order_id: otherOrderId,
      razorpay_payment_id: otherPaymentId,
      razorpay_signature: validSignatureForOrder2,
    });
    const json = (await res.json()) as { error?: string };

    expect(res.status).toBe(400);
    expect(json.error).toContain("does not match");
    expect(dbState.invoices[0]?.status).toBe("sent");
    expect(dbState.rpcCalls).toHaveLength(0);
    expect(mockFetchRazorpayPayment).not.toHaveBeenCalled();
    expect(mockFetchRazorpayOrder).not.toHaveBeenCalled();
  });

  it("rejects when Razorpay's server-side order notes belong to a different invoice", async () => {
    const orderId = "order_inv_1";
    const paymentId = "pay_cross_notes";
    const signature = signCheckout(orderId, paymentId);

    mockFetchRazorpayPayment.mockResolvedValue({
      id: paymentId,
      order_id: orderId,
      amount: 118000,
      currency: "INR",
      status: "captured",
    });
    mockFetchRazorpayOrder.mockResolvedValue({
      id: orderId,
      amount: 118000,
      currency: "INR",
      receipt: "INV-0002",
      status: "paid",
      notes: {
        invoice_id: "inv-2",
        business_id: "biz-1",
      },
    });

    const res = await callVerify("token-1", {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });
    const json = (await res.json()) as { error?: string };

    expect(res.status).toBe(400);
    expect(json.error).toContain("does not belong to this invoice");
    expect(dbState.invoices[0]?.status).toBe("sent");
    expect(dbState.rpcCalls).toHaveLength(0);
  });

  it("rejects missing or invalid order IDs in the request or on the invoice", async () => {
    const missingOrderRes = await callVerify("token-1", {
      razorpay_payment_id: "pay_inv_1",
      razorpay_signature: "sig",
    });
    expect(missingOrderRes.status).toBe(400);

    const invalidTypeOrderRes = await callVerify("token-1", {
      razorpay_order_id: 12345,
      razorpay_payment_id: "pay_inv_1",
      razorpay_signature: "sig",
    });
    expect(invalidTypeOrderRes.status).toBe(400);

    dbState.invoices[0]!.razorpay_order_id = null;
    const noInvoiceOrderRes = await callVerify("token-1", {
      razorpay_order_id: "order_inv_1",
      razorpay_payment_id: "pay_inv_1",
      razorpay_signature: signCheckout("order_inv_1", "pay_inv_1"),
    });
    const noInvoiceOrderJson = (await noInvoiceOrderRes.json()) as { error?: string };
    expect(noInvoiceOrderRes.status).toBe(400);
    expect(noInvoiceOrderJson.error).toContain("No Razorpay payment order");
    expect(dbState.rpcCalls).toHaveLength(0);
  });

  it("rejects an invalid signature even when order ID matches the invoice", async () => {
    const res = await callVerify("token-1", {
      razorpay_order_id: "order_inv_1",
      razorpay_payment_id: "pay_inv_1",
      razorpay_signature: "0".repeat(64),
    });
    const json = (await res.json()) as { error?: string };

    expect(res.status).toBe(400);
    expect(json.error).toContain("signature verification failed");
    expect(dbState.invoices[0]?.status).toBe("sent");
    expect(mockFetchRazorpayPayment).not.toHaveBeenCalled();
    expect(mockFetchRazorpayOrder).not.toHaveBeenCalled();
    expect(dbState.rpcCalls).toHaveLength(0);
  });

  it("preserves idempotency on same-invoice replay and blocks cross-invoice payment replay", async () => {
    const orderId = "order_inv_1";
    const paymentId = "pay_inv_1";
    const signature = signCheckout(orderId, paymentId);

    mockFetchRazorpayPayment.mockResolvedValue({
      id: paymentId,
      order_id: orderId,
      amount: 118000,
      currency: "INR",
      status: "captured",
    });
    mockFetchRazorpayOrder.mockResolvedValue({
      id: orderId,
      amount: 118000,
      currency: "INR",
      receipt: "INV-0001",
      status: "paid",
      notes: {
        invoice_id: "inv-1",
        business_id: "biz-1",
      },
    });

    // 1. Initial legitimate verification
    const first = await callVerify("token-1", {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      ok: true,
      alreadyRecorded: false,
      status: "paid",
    });
    expect(mockSendPaymentConfirmationEmails).toHaveBeenCalledTimes(1);

    // 2. Same-invoice replay succeeds idempotently without re-sending email
    const sameReplay = await callVerify("token-1", {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });
    expect(sameReplay.status).toBe(200);
    expect(await sameReplay.json()).toEqual({
      ok: true,
      alreadyRecorded: true,
      status: "paid",
    });
    expect(mockSendPaymentConfirmationEmails).toHaveBeenCalledTimes(1);

    // 3. Cross-invoice replay against token-2 is rejected and leaves inv-2 unpaid
    const crossReplay = await callVerify("token-2", {
      razorpay_order_id: orderId,
      razorpay_payment_id: paymentId,
      razorpay_signature: signature,
    });
    expect(crossReplay.status).toBe(400);
    expect(dbState.invoices[1]?.status).toBe("sent");
    expect(dbState.rpcCalls.filter((c) => c.args.p_invoice_id === "inv-2")).toHaveLength(0);
  });
});
