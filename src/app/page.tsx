import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2, FileText, Mail, ShieldCheck } from "lucide-react";
import { getAuthenticatedBusiness } from "@/lib/supabase/server";

export default async function HomePage() {
  const auth = await getAuthenticatedBusiness().catch(() => null);
  if (auth) {
    redirect("/dashboard");
  }

  return (
    <div className="min-h-dvh bg-[#f4f6fb] text-slate-900">
      <header className="sticky top-0 z-20 border-b border-slate-200/80 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 font-bold text-slate-900">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-xs font-bold text-white shadow-sm sm:h-9 sm:w-9 sm:text-sm">
              QI
            </span>
            <span className="truncate text-base tracking-tight sm:text-lg">Quick Invoice</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href="/login"
              className="whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-xs transition-colors hover:bg-slate-50 sm:px-4 sm:text-sm"
            >
              Sign in
            </Link>
            <Link
              href="/signup"
              className="whitespace-nowrap rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 sm:px-4 sm:text-sm"
            >
              Get started
            </Link>
          </div>
        </div>
      </header>

      <main className="bg-gradient-to-b from-indigo-50/70 via-transparent to-transparent">
        <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6 sm:py-20">
          <div className="max-w-2xl space-y-5">
            <span className="inline-flex items-center rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
              Built for Indian Small Businesses
            </span>
            <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-5xl sm:leading-[1.12]">
              Send GST invoices, attach PDFs, and get paid online.
            </h1>
            <p className="text-base leading-relaxed text-slate-600 sm:text-lg">
              Set up your business profile, connect your own Razorpay Test Mode account and email
              address, and send professional invoices to your customers in minutes.
            </p>
            <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:flex-wrap">
              <Link
                href="/signup"
                className="inline-flex items-center justify-center rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700"
              >
                Set up your business
              </Link>
              <Link
                href="/login"
                className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white px-5 py-3 text-sm font-semibold text-slate-800 shadow-xs transition-colors hover:bg-slate-50"
              >
                Sign in to existing business
              </Link>
            </div>
          </div>

          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                title: "Exact GST & Paisa Math",
                body: "Accurate down to the last paisa with Indian Rupee formatting and IST due dates.",
                Icon: FileText,
              },
              {
                title: "Your Own Email",
                body: "Send invoices directly from your own email account with PDFs attached.",
                Icon: Mail,
              },
              {
                title: "Your Own Razorpay",
                body: "Payments go straight to your connected Razorpay account with webhook verification.",
                Icon: ShieldCheck,
              },
              {
                title: "Instant PDF & Tracking",
                body: "Track Draft, Sent, Paid, and Overdue invoices from one clean dashboard.",
                Icon: CheckCircle2,
              },
            ].map(({ title, body, Icon }) => (
              <div
                key={title}
                className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
              >
                <div className="inline-flex rounded-xl bg-indigo-50 p-2.5 text-indigo-700">
                  <Icon className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2 className="mt-3.5 text-sm font-bold text-slate-900">{title}</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}
