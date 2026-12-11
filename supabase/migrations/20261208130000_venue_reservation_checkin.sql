begin;
alter table public.table_reservations add column checked_in_at timestamptz, add column checked_in_by uuid references public.profiles(id);
create function public.redeem_venue_table_booking(booking_qr_code text)
returns table(receipt_id uuid,order_id uuid,order_number text,ticket_title text,event_name text,buyer_id uuid,redeemed_at timestamptz,order_status text,receipt_kind text,quantity integer,total_price numeric,currency text)
language plpgsql security definer set search_path=public as $$
declare booking public.table_reservations; purchase public.orders; actor uuid:=auth.uid();
begin
 if actor is null then raise exception using errcode='42501',message='Authentication required'; end if;
 if booking_qr_code !~ '^RESERVATION:[0-9a-fA-F-]{36}$' then raise exception 'Invalid reservation QR code'; end if;
 select * into booking from public.table_reservations r where r.id=substring(booking_qr_code from 13)::uuid for update;
 if not found then raise exception 'Reservation not found'; end if;
 if booking.venue_id is distinct from actor then raise exception using errcode='42501',message='This reservation belongs to another business'; end if;
 if booking.checked_in_at is not null then raise exception 'Reservation has already been checked in'; end if;
 select * into purchase from public.orders o where o.id=booking.order_id for share;
 if not found or purchase.payment_status<>'paid' or booking.status<>'confirmed' then raise exception 'Only paid, confirmed reservations can be checked in'; end if;
 update public.table_reservations r set checked_in_at=now(),checked_in_by=actor where r.id=booking.id returning * into booking;
 return query select booking.id,purchase.id,purchase.order_number,booking.table_name,'Venue table reservation'::text,purchase.user_id,booking.checked_in_at,purchase.status,'reservation'::text,booking.party_size,booking.paid_amount,booking.currency;
end $$;
revoke all on function public.redeem_venue_table_booking(text) from public,anon,authenticated;
grant execute on function public.redeem_venue_table_booking(text) to authenticated;
commit;
