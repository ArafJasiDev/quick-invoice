import type { SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret } from "./crypto";
import { formatDisplayDateTimeIST } from "./dates";
import { formatSmtpError, sendBusinessEmail } from "./email";
import { buildPdfDataFromInvoice } from "./invoice-service";
import { formatINR } from "./money";
import { generateInvoicePdf } from "./pdf";
import type { BusinessRow, InvoiceItemRow, InvoiceRow } from "./supabase/mappers";

/**
 * Sends a payment receipt (with PAID PDF attached) to the customer and a
 * payment notification to the business owner if the business has email configured.
 * Failures are logged and swallowed so payment confirmation never fails.
 */
export async function sendPaymentConfirmationEmails(params: {
  admin: SupabaseClient;
  invoice: InvoiceRow;
  razorpayPaymentId: string;
  amountPaise: number;
  paidAtIso: string;
}): Promise<void> {
  const { admin, invoice, razorpayPaymentId, amountPaise, paidAtIso } = params;

  try {
    const { data: bizData } = await admin
      .from("businesses")
      .select("*")
      .eq("id", invoice.business_id)
      .maybeSingle();

    const biz = bizData as BusinessRow | null;
    if (!biz?.smtp_email || !biz.smtp_password_enc) {
      return;
    }

    const smtpPassword = decryptSecret(biz.smtp_password_enc);
    const { data: itemsData } = await admin
      .from("invoice_items")
      .select("*")
      .eq("invoice_id", invoice.id)
      .order("sort_order", { ascending: true });

    const paidInvoice: InvoiceRow = {
      ...invoice,
      status: "paid",
      paid_at: paidAtIso,
    };

    const pdfBuffer = await generateInvoicePdf(
      buildPdfDataFromInvoice(paidInvoice, (itemsData ?? []) as InvoiceItemRow[])
    );

    const amountStr = formatINR(amountPaise);
    const paidTimeStr = formatDisplayDateTimeIST(paidAtIso);
    const safeFileName = invoice.invoice_number.replaceAll(/[^a-zA-Z0-9._-]/g, "_");
    const smtp = {
      host: biz.smtp_host,
      port: biz.smtp_port,
      secure: biz.smtp_secure,
      email: biz.smtp_email,
      password: smtpPassword,
    };

    // 1. Customer payment receipt with PAID PDF
    const customerSubject = `Payment receipt for Invoice ${invoice.invoice_number} — ${invoice.business_name_snapshot}`;
    try {
      await sendBusinessEmail({
        smtp,
        fromName: invoice.business_name_snapshot,
        to: invoice.customer_email_snapshot,
        subject: customerSubject,
        text:
          `Hi ${invoice.customer_name_snapshot},\n\n` +
          `Thank you! We have received your payment of ${amountStr} for invoice ${invoice.invoice_number}.\n\n` +
          `Payment ID: ${razorpayPaymentId}\n` +
          `Paid at: ${paidTimeStr}\n\n` +
          `Your PAID invoice PDF is attached for your records.\n\n` +
          `Regards,\n${invoice.business_name_snapshot}`,
        attachment: {
          filename: `${safeFileName}-PAID.pdf`,
          content: pdfBuffer,
        },
      });

      await admin.from("invoice_send_logs").insert({
        invoice_id: invoice.id,
        business_id: invoice.business_id,
        recipient_email: invoice.customer_email_snapshot,
        subject: customerSubject,
        status: "sent",
        error_message: null,
      });
    } catch (custErr) {
      await admin.from("invoice_send_logs").insert({
        invoice_id: invoice.id,
        business_id: invoice.business_id,
        recipient_email: invoice.customer_email_snapshot,
        subject: customerSubject,
        status: "failed",
        error_message: formatSmtpError(custErr),
      });
    }

    // 2. Business owner payment alert
    const ownerEmail = (biz.contact_email || biz.smtp_email).trim();
    if (ownerEmail) {
      try {
        await sendBusinessEmail({
          smtp,
          fromName: "Quick Invoice",
          to: ownerEmail,
          subject: `Payment received: ${invoice.invoice_number} (${amountStr})`,
          text:
            `Good news!\n\n` +
            `${invoice.customer_name_snapshot} (${invoice.customer_email_snapshot}) paid invoice ${invoice.invoice_number}.\n\n` +
            `Amount: ${amountStr}\n` +
            `Payment ID: ${razorpayPaymentId}\n` +
            `Paid at: ${paidTimeStr}\n`,
        });
      } catch {
        // Owner alert failure should never block checkout/webhook response
      }
    }
  } catch {
    // Non-fatal: payment is already safely recorded in PostgreSQL
  }
}
