import type { PrismaClient } from '@zevora/db';
import { AppError } from '../../lib/app-error.js';
import type { SecretBox } from '../../lib/secret-box.js';
import type { SellerKeys } from './seller-razorpay.js';

/** A seller's own Razorpay keys, decrypted just for this call. */
export async function loadSellerKeys(
  prisma: PrismaClient,
  box: SecretBox | undefined,
  sellerId: string,
): Promise<SellerKeys> {
  const account = await prisma.sellerAccount.findUnique({ where: { userId: sellerId } });
  if (!box || !account) {
    throw new AppError('SERVICE_UNAVAILABLE', 'This seller cannot take payments right now');
  }
  return { keyId: account.keyId, keySecret: box.open(account.keySecretEnc, sellerId) };
}
