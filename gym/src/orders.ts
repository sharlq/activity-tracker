// Orders for رقيب (#/orders): type what you want done ("log machboos for lunch", "move tomorrow's
// gym to 6"), and the PC does it through Claude Code as soon as it's on (tracker/src/orders.ts).
// The list shows each order's state and Claude's reply, live from Convex.
import type { ConvexClient } from 'convex/browser';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../convex/_generated/api';
import { attempt, h } from './ui.ts';

export type OrderList = FunctionReturnType<typeof api.orders.list>;
type OrderRow = OrderList[number];

export interface OrdersCtx {
  client: ConvexClient;
  key: string;
}

// Kept across redraws, so an update arriving mid-typing doesn't wipe the draft.
const box = h('textarea', {
  class: 'field order-box',
  dir: 'auto',
  rows: 3,
  maxlength: 2000,
  placeholder: 'e.g. Log machboos for lunch, about 650 kcal',
  'aria-label': 'Order for رقيب',
}) as HTMLTextAreaElement;

const LABEL: Record<string, string> = {
  queued: 'Waiting for the PC',
  running: 'Running on the PC…',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

function when(ms: number): string {
  const d = new Date(ms);
  const today = new Date().toDateString() === d.toDateString();
  const time = d.toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false });
  return today ? time : `${d.toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'short' })} ${time}`;
}

function item(o: OrderRow, ctx: OrdersCtx): HTMLElement {
  return h(
    'li',
    { class: `order ${o.status}` },
    h('div', { class: 'order-head' }, h('span', { class: 'order-state' }, LABEL[o.status] ?? o.status), h('span', { class: 'muted small' }, when(o.createdAt))),
    h('p', { class: 'order-text', dir: 'auto' }, o.text),
    o.reply ? h('p', { class: 'order-reply small', dir: 'auto' }, o.reply) : null,
    o.status === 'queued'
      ? h('button', { class: 'btn ghost small', onclick: () => void attempt(() => ctx.client.mutation(api.orders.cancel, { key: ctx.key, id: o.id }), 'Cancelled') }, 'Cancel')
      : null,
  );
}

export function ordersScreen(list: OrderList, ctx: OrdersCtx): HTMLElement[] {
  const send = async () => {
    const text = box.value.trim();
    if (!text) return box.focus();
    if (await attempt(() => ctx.client.mutation(api.orders.add, { key: ctx.key, text }), 'Sent: the PC will do it when it’s on')) box.value = '';
  };
  box.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void send();
  };
  return [
    h('header', { class: 'top' }, h('div', { class: 'top-row' }, h('h1', null, 'Orders'), h('a', { class: 'btn ghost small', href: '#/' }, 'Today'))),
    h(
      'main',
      { class: 'pad-x stack' },
      h('p', { class: 'muted small' }, 'Tell رقيب what to do. Claude does it on the PC as soon as the PC is on, and its reply shows here.'),
      box,
      h('button', { class: 'btn primary big', onclick: () => void send() }, 'Send'),
      list.length ? h('ul', { class: 'orders' }, ...list.map((o) => item(o, ctx))) : h('p', { class: 'muted' }, 'No orders yet.'),
    ),
  ];
}
