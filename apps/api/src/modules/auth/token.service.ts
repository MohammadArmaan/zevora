import {
  importPKCS8,
  importSPKI,
  jwtVerify,
  SignJWT,
  errors as joseErrors,
  type CryptoKey,
} from 'jose';
import type { Env } from '../../config/env.js';
import { AppError } from '../../lib/app-error.js';
import type { AuthContext } from '../../types/auth.js';

const ALG = 'EdDSA';

/** Issues and verifies short-lived access tokens (JWT, Ed25519). */
export class TokenService {
  private constructor(
    private readonly privateKey: CryptoKey,
    private readonly publicKey: CryptoKey,
    private readonly config: Pick<
      Env,
      'JWT_KID' | 'JWT_ISSUER' | 'JWT_AUDIENCE' | 'ACCESS_TOKEN_TTL_SECONDS'
    >,
  ) {}

  static async create(env: Env): Promise<TokenService> {
    const [privateKey, publicKey] = await Promise.all([
      importPKCS8(env.JWT_PRIVATE_KEY, ALG),
      importSPKI(env.JWT_PUBLIC_KEY, ALG),
    ]);
    return new TokenService(privateKey, publicKey, env);
  }

  get ttlSeconds(): number {
    return this.config.ACCESS_TOKEN_TTL_SECONDS;
  }

  sign(context: AuthContext): Promise<string> {
    return new SignJWT({ sid: context.sessionId, did: context.deviceId })
      .setProtectedHeader({ alg: ALG, kid: this.config.JWT_KID, typ: 'JWT' })
      .setSubject(context.userId)
      .setIssuer(this.config.JWT_ISSUER)
      .setAudience(this.config.JWT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${this.config.ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(this.privateKey);
  }

  async verify(token: string): Promise<AuthContext> {
    return (await this.inspect(token)).context;
  }

  /** Like `verify`, plus the token's expiry (epoch seconds) for long-lived connections. */
  async inspect(token: string): Promise<{ context: AuthContext; exp: number }> {
    try {
      const { payload } = await jwtVerify(token, this.publicKey, {
        algorithms: [ALG],
        issuer: this.config.JWT_ISSUER,
        audience: this.config.JWT_AUDIENCE,
      });
      if (
        typeof payload.sub !== 'string' ||
        typeof payload.sid !== 'string' ||
        typeof payload.did !== 'string'
      ) {
        throw new AppError('UNAUTHENTICATED', 'Malformed access token');
      }
      return {
        context: { userId: payload.sub, sessionId: payload.sid, deviceId: payload.did },
        exp: payload.exp ?? 0,
      };
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error instanceof joseErrors.JWTExpired) {
        throw new AppError('TOKEN_EXPIRED', 'Access token expired');
      }
      throw new AppError('UNAUTHENTICATED', 'Invalid access token');
    }
  }
}
