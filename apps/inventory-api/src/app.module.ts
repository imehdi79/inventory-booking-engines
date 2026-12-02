import { Module, type DynamicModule } from '@nestjs/common';
import {
  INVENTORY_FIELD_POLICIES,
  INVENTORY_ROLE_PERMISSIONS,
  INVENTORY_ROLES,
  INVENTORY_WRITE_POLICIES,
} from '@repo/contracts';
import { HealthModule, LoggingModule } from '@repo/server-kit';
import { TenancyModule } from '@repo/tenancy';
import { AdjustmentsModule } from './adjustments/adjustments.module.js';
import { CatalogModule } from './catalog/catalog.module.js';
import type { AppConfig } from './config.js';
import { DatabaseModule } from './db/database.module.js';
import { DemoModule } from './demo/demo.module.js';
import { ReservationsModule } from './reservations/reservations.module.js';
import { inventoryScopeResolvers } from './scope/resolvers.js';
import { StockModule } from './stock/stock.module.js';
import { TransfersModule } from './transfers/transfers.module.js';
import { ValuationModule } from './valuation/valuation.module.js';

@Module({})
export class AppModule {
  static register(config: AppConfig): DynamicModule {
    return {
      module: AppModule,
      imports: [
        LoggingModule.forRoot(config.LOG_LEVEL),
        DatabaseModule.forRoot(config),
        HealthModule.forRoot(),
        TenancyModule.forRoot({
          appName: 'inventory-api',
          roles: INVENTORY_ROLES,
          permissions: INVENTORY_ROLE_PERMISSIONS,
          fieldPolicies: INVENTORY_FIELD_POLICIES,
          writePolicies: INVENTORY_WRITE_POLICIES,
          scopeResolvers: inventoryScopeResolvers,
        }),
        StockModule,
        CatalogModule,
        ReservationsModule,
        TransfersModule,
        AdjustmentsModule,
        ValuationModule,
        DemoModule,
      ],
    };
  }
}
