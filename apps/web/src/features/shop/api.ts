import {
  listingSchema,
  shopSchema,
  type ListingInput,
  type SellerKeysInput,
} from '@zevora/contracts';
import { api } from '@/lib/api/client';

export const shopKey = ['shop'] as const;

export const shopApi = {
  get: () => api('/shop', { schema: shopSchema }),
  connect: (input: SellerKeysInput) => api('/shop/account', { method: 'PUT', body: input }),
  disconnect: () => api('/shop/account', { method: 'DELETE' }),
  save: (input: ListingInput, id?: string) =>
    api(id ? `/shop/listings/${id}` : '/shop/listings', {
      method: id ? 'PUT' : 'POST',
      body: input,
      schema: listingSchema,
    }),
  remove: (id: string) => api(`/shop/listings/${id}`, { method: 'DELETE' }),
};
