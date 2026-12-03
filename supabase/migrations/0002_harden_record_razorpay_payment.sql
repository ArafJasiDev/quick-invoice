-- Restrict SECURITY DEFINER payment recording RPC exclusively to service_role.
-- Prevents anon or authenticated clients from invoking record_razorpay_payment directly.

revoke all on function public.record_razorpay_payment(
  uuid,
  text,
  text,
  bigint,
  text,
  text,
  jsonb
) from public, anon, authenticated;

grant execute on function public.record_razorpay_payment(
  uuid,
  text,
  text,
  bigint,
  text,
  text,
  jsonb
) to service_role;
