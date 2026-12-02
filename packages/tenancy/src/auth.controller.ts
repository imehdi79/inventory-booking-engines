import { Body, Controller, Get, HttpCode, Inject, Post } from '@nestjs/common';
import {
  DemoLoginRequest,
  LoginRequest,
  type DemoUser,
  type LoginResponse,
  type Me,
} from '@repo/contracts';
import { APP_CONFIG, AppError, Public, ZodValidationPipe } from '@repo/server-kit';
import {
  USER_DIRECTORY,
  hashPassword,
  signToken,
  verifyPassword,
  type AuthUserRecord,
  type UserDirectory,
} from './auth.js';
import { getRequestContext } from './context.js';
import { Serialize } from './field-policy.js';
import { TENANCY_OPTIONS, type TenancyModuleOptions } from './options.js';
import { Authenticated, effectivePermissions } from './permissions.js';
import type { TenancyConfig } from './request.js';
import type { RoleGrant } from './types.js';

// Verified against when the email is unknown, so a miss costs the same time as a wrong password.
let decoyHash: Promise<string> | undefined;

function meOf(user: AuthUserRecord, roles: RoleGrant[], opts: TenancyModuleOptions): Me {
  return {
    userId: user.id,
    name: user.name,
    email: user.email,
    orgId: user.orgId,
    orgName: user.orgName,
    orgKind: user.orgKind,
    roles,
    permissions: effectivePermissions(roles, opts.permissions),
  };
}

@Public()
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
    @Inject(TENANCY_OPTIONS) private readonly opts: TenancyModuleOptions,
    @Inject(APP_CONFIG) private readonly cfg: TenancyConfig,
  ) {}

  private async issue(user: AuthUserRecord): Promise<LoginResponse> {
    const roles = await this.directory.rolesFor(user.id);
    const { token, expiresAt } = await signToken(user, roles, {
      secret: this.cfg.JWT_SECRET,
      issuer: this.cfg.JWT_ISSUER,
    });
    return { token, expiresAt, user: meOf(user, roles, this.opts) };
  }

  private requireDemo(): void {
    if (!this.cfg.DEMO_MODE) throw new AppError('NOT_FOUND');
  }

  @Post('login')
  @HttpCode(200)
  @Serialize(null)
  async login(
    @Body(new ZodValidationPipe(LoginRequest)) body: LoginRequest,
  ): Promise<LoginResponse> {
    const user = await this.directory.findByEmail(body.email);
    decoyHash ??= hashPassword('decoy-password');
    const ok = await verifyPassword(user?.passwordHash ?? (await decoyHash), body.password);
    if (!user || !ok) throw new AppError('INVALID_CREDENTIALS');
    return this.issue(user);
  }

  @Get('demo-users')
  @Serialize(null)
  async demoUsers(): Promise<DemoUser[]> {
    this.requireDemo();
    return this.directory.listDemoUsers();
  }

  @Post('demo-login')
  @HttpCode(200)
  @Serialize(null)
  async demoLogin(
    @Body(new ZodValidationPipe(DemoLoginRequest)) body: DemoLoginRequest,
  ): Promise<LoginResponse> {
    this.requireDemo();
    const user = await this.directory.findById(body.userId);
    // Only users listed as demo users may be logged in without a password.
    const demo = user && (await this.directory.listDemoUsers()).some((d) => d.id === user.id);
    if (!user || !demo) throw new AppError('NOT_FOUND');
    return this.issue(user);
  }
}

@Controller('me')
export class MeController {
  constructor(
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
    @Inject(TENANCY_OPTIONS) private readonly opts: TenancyModuleOptions,
  ) {}

  @Get()
  @Authenticated()
  @Serialize(null)
  async me(): Promise<Me> {
    const ctx = getRequestContext();
    const user = await this.directory.findById(ctx.userId);
    if (!user) throw new AppError('UNAUTHENTICATED');
    return meOf(user, ctx.roles, this.opts);
  }
}
