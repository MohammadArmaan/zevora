import { z } from 'zod';
import { idSchema } from './common';

export const sellerKeysInputSchema = z.object({
  keyId: z
    .string()
    .trim()
    .regex(
      /^rzp_(test|live)_[A-Za-z0-9]+$/,
      'A Razorpay key ID starts with rzp_test_ or rzp_live_',
    ),
  keySecret: z.string().trim().min(8, 'That secret is too short').max(100),
});
export type SellerKeysInput = z.infer<typeof sellerKeysInputSchema>;

export const listingInputSchema = z.object({
  botId: idSchema,
  title: z.string().trim().min(1, 'Give it a name').max(80),
  details: z.string().trim().max(500).default(''),
  venue: z.string().trim().max(120).default(''),
  startsAt: z.iso.datetime().nullable().default(null),
  pricePaise: z
    .number()
    .int()
    .min(100, 'The lowest price is ₹1')
    .max(10_000_000, 'The highest price is ₹1,00,000'),
  quantity: z.number().int().min(1, 'At least one').max(10_000),
  active: z.boolean().default(true),
});
export type ListingInput = z.infer<typeof listingInputSchema>;

export const listingSchema = listingInputSchema.extend({ id: idSchema });
export type ListingDto = z.infer<typeof listingSchema>;

export const shopSchema = z.object({
  /** How many bots this person's plan lets sell; 0 means the plan does not include selling. */
  allowedBots: z.number().int(),
  /** False when this server cannot store seller keys. */
  configured: z.boolean(),
  account: z.object({ keyId: z.string(), live: z.boolean() }).nullable(),
  listings: z.array(listingSchema),
});
export type ShopDto = z.infer<typeof shopSchema>;

/** What a buyer sees of a bot's listings. */
export const storeItemSchema = z.object({
  id: idSchema,
  title: z.string(),
  details: z.string(),
  venue: z.string(),
  startsAt: z.iso.datetime().nullable(),
  pricePaise: z.number().int(),
  quantity: z.number().int(),
});
export type StoreItem = z.infer<typeof storeItemSchema>;

export const storeSchema = z.object({
  /** False when the seller has not finished setting up, so nothing can be bought yet. */
  buyable: z.boolean(),
  items: z.array(storeItemSchema),
});
export type StoreDto = z.infer<typeof storeSchema>;

export const MAX_PER_ORDER = 10;
export const ORDER_HOLD_MINUTES = 10;

export const orderInputSchema = z.object({
  listingId: idSchema,
  /** The buyer's chat with the bot: orders are placed in the chat. */
  conversationId: idSchema,
  quantity: z.number().int().min(1).max(MAX_PER_ORDER),
});
export type OrderInput = z.infer<typeof orderInputSchema>;

export const orderStatusSchema = z.enum(['PENDING', 'PAID', 'EXPIRED', 'CANCELLED', 'REFUNDED']);

export const orderSchema = z.object({
  id: idSchema,
  status: orderStatusSchema,
  title: z.string(),
  venue: z.string(),
  startsAt: z.iso.datetime().nullable(),
  quantity: z.number().int(),
  amountPaise: z.number().int(),
  holdExpiresAt: z.iso.datetime(),
  /** Only once it is paid, and only to the buyer. */
  tickets: z.array(z.object({ code: z.string(), checkedIn: z.boolean() })),
});
export type OrderDto = z.infer<typeof orderSchema>;

/** What the browser needs to open Razorpay's window for an order. */
export const orderCheckoutSchema = z.object({
  order: orderSchema,
  keyId: z.string(),
  razorpayOrderId: z.string(),
  name: z.string(),
  email: z.string(),
});
export type OrderCheckoutDto = z.infer<typeof orderCheckoutSchema>;

export const confirmOrderInputSchema = z.object({
  razorpayPaymentId: z.string().min(1).max(100),
  razorpaySignature: z.string().min(1).max(200),
});
export type ConfirmOrderInput = z.infer<typeof confirmOrderInputSchema>;

/** Stored on the chat message that announces a purchase. */
export const orderReferenceSchema = z.object({
  id: idSchema,
  title: z.string(),
  quantity: z.number().int(),
  amountPaise: z.number().int(),
  refunded: z.boolean().default(false),
});
export type OrderReference = z.infer<typeof orderReferenceSchema>;

/** One sale, as its seller sees it. The seller never gets ticket codes: those are the buyer's. */
export const sellerOrderSchema = z.object({
  id: idSchema,
  status: orderStatusSchema,
  title: z.string(),
  venue: z.string(),
  startsAt: z.iso.datetime().nullable(),
  quantity: z.number().int(),
  amountPaise: z.number().int(),
  createdAt: z.iso.datetime(),
  paidAt: z.iso.datetime().nullable(),
  refundedAt: z.iso.datetime().nullable(),
  buyer: z.object({ name: z.string(), username: z.string().nullable() }),
  ticketsUsed: z.number().int(),
});
export type SellerOrderDto = z.infer<typeof sellerOrderSchema>;

export const salesSchema = z.object({
  summary: z.object({
    paidOrders: z.number().int(),
    ticketsSold: z.number().int(),
    ticketsUsed: z.number().int(),
    revenuePaise: z.number().int(),
    refundedPaise: z.number().int(),
  }),
  items: z.array(sellerOrderSchema),
  /** Pass back to get the next page; null when there are no more. */
  nextCursor: z.string().nullable(),
});
export type SalesDto = z.infer<typeof salesSchema>;

export const checkInInputSchema = z.object({ code: z.string().trim().min(4).max(100) });
export type CheckInInput = z.infer<typeof checkInInputSchema>;

export const checkInResultSchema = z.object({
  /** `already`: the ticket is real but was used before, at `usedAt`. */
  result: z.enum(['ok', 'already']),
  title: z.string(),
  venue: z.string(),
  startsAt: z.iso.datetime().nullable(),
  buyerName: z.string(),
  /** "Ticket 2 of 3" */
  number: z.number().int(),
  of: z.number().int(),
  usedAt: z.iso.datetime(),
});
export type CheckInResultDto = z.infer<typeof checkInResultSchema>;
