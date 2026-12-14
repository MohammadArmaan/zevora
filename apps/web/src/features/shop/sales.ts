import { checkInResultSchema, salesSchema } from '@zevora/contracts';
import { api, apiBlob } from '@/lib/api/client';

export const salesKey = ['sales'] as const;

export const salesApi = {
  page: (cursor?: string) =>
    api(`/shop/sales${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`, {
      schema: salesSchema,
    }),
  checkIn: (code: string) =>
    api('/shop/sales/check-in', { method: 'POST', body: { code }, schema: checkInResultSchema }),
  refund: (orderId: string) => api(`/shop/sales/orders/${orderId}/refund`, { method: 'POST' }),
  /** The spreadsheet, saved to the device. */
  async download() {
    const file = await apiBlob('/shop/sales/export');
    const url = URL.createObjectURL(file);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'zevora-sales.csv';
    link.click();
    URL.revokeObjectURL(url);
  },
};
