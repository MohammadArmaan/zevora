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
