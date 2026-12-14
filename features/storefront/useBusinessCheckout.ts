// Guest checkout state for a business's QR page: one payment attempt at a time,
// remembered across the Stripe/Paystack round trip, and only trusted once the
// server has verified it with the payment provider.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform } from 'react-native';
import { uuid } from 'expo-modules-core';
import { supabase } from '@/lib/supabase';
import { validWebAttempt, webPaymentOptions, type WebBuyerRegion, type WebMethod } from '@/utils/web-payment-methods';

export type CheckoutKind = 'menu' | 'venue' | 'tab';
export type BillPayment = { tabId: string; token: string; tip: number; tableId: string };
export type PaymentState = 'reserved' | 'paid' | 'released' | null;
export type VenueBooking = { tableId: string; startsAt: string; partySize: number; name: string; note?: string | null };

const isCheckoutUrl = (url: unknown): url is string => typeof url === 'string' && /^https:\/\/checkout\.(stripe|paystack)\.com\//.test(url);

async function readError(result: { data: any; error: any }) {
  let data = result.data;
  if (result.error) {
    try { data = await result.error.context?.json(); } catch { /* keep the generic message */ }
  }
  return data;
}

export function useBusinessCheckout(businessId: string, returnAttempt?: string) {
  const storageKey = `60seconds-business-checkout:${businessId}`;
  const [attemptKey, setAttemptKey] = useState<string | null>(null);
  const [paymentState, setPaymentState] = useState<PaymentState>(null);
  const [kind, setKind] = useState<CheckoutKind | null>(null);
  const [resumeUrl, setResumeUrl] = useState<string | null>(null);
  const [trackingCode, setTrackingCode] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [buyerRegion, setBuyerRegion] = useState<WebBuyerRegion>('OTHER');
  const [paymentMethod, setPaymentMethod] = useState<WebMethod>('stripe_card');
  const busyRef = useRef(false);

  const remember = (key: string | null) => {
    if (Platform.OS !== 'web') return;
    try { key ? window.sessionStorage.setItem(storageKey, key) : window.sessionStorage.removeItem(storageKey); } catch { /* storage disabled */ }
  };

  useEffect(() => {
    setAttemptKey(null); setPaymentState(null); setResumeUrl(null);
    if (validWebAttempt(returnAttempt)) { setAttemptKey(returnAttempt); return; }
    if (Platform.OS === 'web') {
      try {
        const saved = window.sessionStorage.getItem(storageKey);
        if (validWebAttempt(saved)) setAttemptKey(saved);
      } catch { /* the return URL still carries the attempt */ }
    }
  }, [returnAttempt, storageKey]);

  const checkStatus = useCallback(async (key: string | null = attemptKey) => {
    if (!key || busyRef.current) return;
    busyRef.current = true; setBusy(true); setError('');
    try {
      const result = await supabase.functions.invoke('business-storefront', { body: { action: 'checkout-status', businessId, requestKey: key } });
      const data = await readError(result);
      if (result.error || data?.error) throw new Error(data?.error || 'Unable to check payment status. Please try again.');
      setKind(data.kind); setPaymentState(data.state); setTrackingCode(data.trackingCode || null); setResumeUrl(data.url || null);
      setNotice(data.state === 'paid'
        ? (data.emailSent ? 'Your QR receipt has been emailed to you.' : 'Your QR receipt email is on its way.')
        : data.state === 'released' ? 'This checkout expired or failed. Nothing was charged. You can start again.'
        : 'Payment is pending. Resume the payment, or check again after paying.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to check payment status.');
    } finally {
      busyRef.current = false; setBusy(false);
    }
  }, [attemptKey, businessId]);

  useEffect(() => { if (attemptKey) void checkStatus(attemptKey); }, [attemptKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const openCheckout = async (url: string) => {
    if (!isCheckoutUrl(url)) throw new Error('Checkout unavailable');
    if (Platform.OS === 'web') window.location.assign(url);
    else await Linking.openURL(url);
  };

  /** Starts a purchase; quantities or the booking are validated again on the server. */
  const start = async (checkoutKind: CheckoutKind, email: string, payload: { items?: { id: string; quantity: number }[]; booking?: VenueBooking; bill?: BillPayment }, currency: string) => {
    if (busyRef.current || (attemptKey && paymentState === 'reserved')) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Enter a valid email address for your receipt.'); return; }
    const options = webPaymentOptions(buyerRegion, currency);
    const method = options.some(option => option.id === paymentMethod) ? paymentMethod : options[0].id;
    const requestKey = String(uuid.v4());
    busyRef.current = true; setBusy(true); setError(''); setNotice('');
    setAttemptKey(requestKey); setKind(checkoutKind); setPaymentState('reserved'); remember(requestKey);
    try {
      const result = await supabase.functions.invoke('business-storefront', { body: {
        action: 'checkout', businessId, kind: checkoutKind, email: email.trim(), ...payload, requestKey, buyerRegion, paymentMethod: method,
      } });
      const data = await readError(result);
      if (result.error || data?.error) {
        if (data?.reserved === false) { setAttemptKey(null); setPaymentState(null); remember(null); }
        throw new Error(data?.error || 'Checkout may have started. Check payment status before paying again.');
      }
      if (data.completed) { setPaymentState('paid'); setNotice('Payment confirmed. Your receipt is being emailed.'); return; }
      setResumeUrl(data.url);
      await openCheckout(data.url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to open checkout. Check payment status before retrying.');
    } finally {
      busyRef.current = false; setBusy(false);
    }
  };

  /** Clears a finished attempt so the guest can buy something else. */
  const reset = () => {
    if (paymentState === 'reserved') return;
    setAttemptKey(null); setPaymentState(null); setKind(null); setResumeUrl(null); setTrackingCode(null); setNotice(''); setError('');
    remember(null);
  };

  return {
    attemptKey, paymentState, kind, resumeUrl, trackingCode, notice, error, busy,
    buyerRegion, setBuyerRegion, paymentMethod, setPaymentMethod,
    pending: !!attemptKey && paymentState === 'reserved',
    start, checkStatus, reset, resume: () => resumeUrl && openCheckout(resumeUrl).catch(e => setError(e.message)),
    setError,
  };
}
