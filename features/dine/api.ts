// Dine-in tabs: guests order from the table QR and pay at the end; staff accept and serve.
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '@/lib/supabase';

export type ItemStatus = 'pending' | 'ordered' | 'preparing' | 'ready' | 'served' | 'void';
export type TabStatus = 'requested' | 'open' | 'billing' | 'paying' | 'paid' | 'closed' | 'declined';
export type TabItem = { id: string; name: string; quantity: number; unitPrice: number; note: string | null; status: ItemStatus; round: number; addedBy: 'guest' | 'staff'; productId: string | null; createdAt: string };
export type Tab = {
  id: string; status: TabStatus; guestName: string | null; partySize: number | null; currency: string; joinCode: string;
  openedByStaff: boolean; createdAt: string; acceptedAt: string | null; billRequestedAt: string | null; closedAt: string | null;
  declineReason: string | null; table: { id: string; name: string }; business: { id: string; name: string };
  items: TabItem[]; total: number; paidOrderId?: string | null;
};
export type TableInfo = { table: { id: string; name: string }; business: { id: string; name: string; avatarUrl: string | null; currency: string }; enabled: boolean; hasOpenTab: boolean };
export type KitchenItem = { id: string; name: string; quantity: number; note: string | null; status: ItemStatus; round: number; table: string; guest: string | null; createdAt: string };
export type KitchenBoard = { label: string; scope: 'all' | 'food' | 'drinks'; business: string; items: KitchenItem[] };
export type Line = { id: string; quantity: number; note?: string };

export const RUNNING: TabStatus[] = ['requested', 'open', 'billing', 'paying'];
export const ITEM_LABEL: Record<ItemStatus, string> = {
  pending: 'Waiting for staff', ordered: 'Ordered', preparing: 'Preparing', ready: 'Ready', served: 'Served', void: 'Removed',
};

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(error.message || 'Something went wrong. Please try again.');
  if (data && typeof data === 'object' && 'error' in data && typeof (data as any).error === 'string') throw new Error((data as any).error);
  return data as T;
}

// ------------------------------------------------------------------ guest access kept on this phone
type Saved = { tabId: string; token: string };
const key = (tableId: string) => `60seconds-dine:${tableId}`;
export async function savedTab(tableId: string): Promise<Saved | null> {
  try {
    const raw = Platform.OS === 'web' ? window.localStorage.getItem(key(tableId)) : await AsyncStorage.getItem(key(tableId));
    const value = raw ? JSON.parse(raw) : null;
    return value && typeof value.tabId === 'string' && typeof value.token === 'string' ? value : null;
  } catch { return null; }
}
export async function saveTab(tableId: string, value: Saved | null): Promise<void> {
  try {
    if (Platform.OS === 'web') value ? window.localStorage.setItem(key(tableId), JSON.stringify(value)) : window.localStorage.removeItem(key(tableId));
    else value ? await AsyncStorage.setItem(key(tableId), JSON.stringify(value)) : await AsyncStorage.removeItem(key(tableId));
  } catch { /* private mode: the tab still works until the page closes */ }
}

// ------------------------------------------------------------------ guests
export const tableInfo = (tableId: string) => call<TableInfo | null>('dine_table', { table_key: tableId });
export const openTab = (tableId: string, guest: string, party: number) =>
  call<{ tabId: string; token: string; tab: Tab }>('dine_open_tab', { table_key: tableId, guest, party });
export const joinTab = (tableId: string, code: string) => call<{ tabId: string; token: string; tab: Tab }>('dine_join_tab', { table_key: tableId, code });
export const getTab = (s: Saved) => call<Tab>('dine_tab', { tab_key: s.tabId, token: s.token });
export const orderItems = (s: Saved, items: Line[]) => call<Tab>('dine_order', { tab_key: s.tabId, token: s.token, items });
export const requestBill = (s: Saved) => call<Tab>('dine_request_bill', { tab_key: s.tabId, token: s.token });

// ------------------------------------------------------------------ staff
export const venueBoard = (businessId: string) => call<{ enabled: boolean; tabs: Tab[] }>('dine_venue_board', { business_key: businessId });
export const acceptTab = (tabId: string) => call<Tab>('dine_accept_tab', { tab_key: tabId });
export const declineTab = (tabId: string, reason: string) => call<Tab>('dine_decline_tab', { tab_key: tabId, reason });
export const staffOpenTab = (tableId: string, guest: string, party: number) => call<Tab>('dine_staff_open_tab', { table_key: tableId, guest, party });
export const staffOrder = (tabId: string, items: Line[]) => call<Tab>('dine_staff_order', { tab_key: tabId, items });
export const setItemStatus = (itemId: string, status: ItemStatus) => call<Tab>('dine_set_item_status', { item_key: itemId, next_status: status });
export const closeTab = (tabId: string, note: string) => call<Tab>('dine_close_tab', { tab_key: tabId, note });

export async function setDineEnabled(businessId: string, enabled: boolean): Promise<void> {
  const { error } = await supabase.from('dine_settings').upsert({ business_id: businessId, enabled, updated_at: new Date().toISOString() });
  if (error) throw error;
}

export type KitchenLink = { id: string; label: string; scope: 'all' | 'food' | 'drinks'; created_at: string; revoked_at: string | null };
export async function kitchenLinks(businessId: string): Promise<KitchenLink[]> {
  const { data, error } = await supabase.from('dine_kitchen_links').select('id,label,scope,created_at,revoked_at')
    .eq('business_id', businessId).is('revoked_at', null).order('created_at');
  if (error) throw error;
  return (data ?? []) as KitchenLink[];
}
export const createKitchenLink = (businessId: string, label: string, scope: KitchenLink['scope']) =>
  call<{ id: string; label: string; scope: string; token: string }>('dine_create_kitchen_link', { business_key: businessId, link_label: label, link_scope: scope });
export async function revokeKitchenLink(id: string): Promise<void> {
  const { error } = await supabase.from('dine_kitchen_links').update({ revoked_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

// ------------------------------------------------------------------ kitchen / bar screen
export const kitchenBoard = (token: string) => call<KitchenBoard>('dine_kitchen_board', { token });
export const kitchenSetStatus = (token: string, itemId: string, status: 'preparing' | 'ready' | 'served') =>
  call<KitchenBoard>('dine_kitchen_set_status', { token, item_key: itemId, next_status: status });

/** The links printed on table QR codes and opened on kitchen screens. */
export const tableUrl = (base: string, tableId: string) => `${base.replace(/\/+$/, '')}/t/${tableId}`;
export const kitchenUrl = (base: string, token: string) => `${base.replace(/\/+$/, '')}/kitchen#${token}`;
