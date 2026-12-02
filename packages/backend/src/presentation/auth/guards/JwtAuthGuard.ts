import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import * as jwt from 'jsonwebtoken';
import { APP_CONFIG, type AppConfig } from '../../../config/AppConfig.js';
import { UserId, HouseholdId } from '@power-budget/core';
import { JWT_ALGORITHM } from '../../../infrastructure/auth/jwt-secret.js';
import {
  SESSION_VERSION_READER,
  type SessionVersionReader,
} from '../../../infrastructure/auth/session-version.js';

export interface JwtRequestUser {
  userId: UserId;
  householdId: HouseholdId | null;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  private readonly secret: string;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(SESSION_VERSION_READER) private readonly sessionVersions: SessionVersionReader,
  ) {
    this.secret = config.jwtSecret;
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const authHeader = request.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or malformed Authorization header');
    }

    const token = authHeader.slice(7);

    const payload = this.verify(token);
    // The token dies with its session version: an account claim bumped the user's (AUTH-002).
    const userId = this.parseUserId(payload.sub);
    const current = await this.sessionVersions.current(userId);
    if (current === null || current !== payload.sessionVersion) {
      throw new UnauthorizedException('Invalid or expired token');
    }
    Object.assign(request, {
      user: {
        userId,
        householdId: payload.householdId === null ? null : HouseholdId.of(payload.householdId),
      } satisfies JwtRequestUser,
    });

    return true;
  }

  /** A signed token whose subject is no user id is a 401, never a 500. */
  private parseUserId(subject: string): UserId {
    try {
      return UserId.of(subject);
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  private verify(token: string): {
    sub: string;
    householdId: string | null;
    sessionVersion: number;
  } {
    try {
      return this.readClaims(jwt.verify(token, this.secret, { algorithms: [JWT_ALGORITHM] }));
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
  }

  private readClaims(decoded: string | jwt.JwtPayload): {
    sub: string;
    householdId: string | null;
    sessionVersion: number;
  } {
    const householdId: unknown = typeof decoded === 'string' ? undefined : decoded['householdId'];
    if (typeof decoded === 'string' || typeof decoded.sub !== 'string') {
      throw new UnauthorizedException('Invalid or expired token');
    }
    if (householdId !== null && typeof householdId !== 'string') {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // A token issued before sessions were versioned has no claim: version 0.
    const sv: unknown = decoded['sv'];
    if (sv !== undefined && typeof sv !== 'number') {
      throw new UnauthorizedException('Invalid or expired token');
    }

    return { sub: decoded.sub, householdId, sessionVersion: sv ?? 0 };
  }
}
