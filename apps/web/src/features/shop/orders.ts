import {
  orderCheckoutSchema,
  orderSchema,
  storeSchema,
  type ConfirmOrderInput,
  type OrderInput,
} from '@zevora/contracts';
import { api } from '@/lib/api/client';

export const storeKey = (botId: string) => ['store', botId] as const;
export const orderKey = (id: string) => ['order', id] as const;

export const ordersApi = {
  store: (botId: string) => api(`/shop/stores/${botId}`, { schema: storeSchema }),
  create: (input: OrderInput) =>
    api('/shop/orders', { method: 'POST', body: input, schema: orderCheckoutSchema }),
  confirm: (id: string, input: ConfirmOrderInput) =>
    api(`/shop/orders/${id}/confirm`, { method: 'POST', body: input, schema: orderSchema }),
  cancel: (id: string) => api(`/shop/orders/${id}/cancel`, { method: 'POST', schema: orderSchema }),
  get: (id: string) => api(`/shop/orders/${id}`, { schema: orderSchema }),
};
