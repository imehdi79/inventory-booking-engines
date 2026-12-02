import { Controller, Get, Param } from '@nestjs/common';
import {
  bookingEndpoints,
  type CancellationPolicyCode,
  type Property,
  type PropertyDetail,
} from '@repo/contracts';
import { AppError, ZodValidationPipe } from '@repo/server-kit';
import { Can, Serialize, currentTx } from '@repo/tenancy';
import { and, eq } from 'drizzle-orm';
import { properties, ratePlans, roomTypes } from '../db/schema.js';

const toProperty = (p: typeof properties.$inferSelect): Property => ({
  id: p.id,
  code: p.code,
  name: p.name,
  timeZone: p.timeZone,
  currency: p.currency,
});

@Controller('properties')
export class PropertiesController {
  @Get()
  @Can('property.read')
  @Serialize(null)
  async list(): Promise<Property[]> {
    const rows = await currentTx()
      .select()
      .from(properties)
      .where(eq(properties.sandbox, false))
      .orderBy(properties.createdAt, properties.code);
    return rows.map(toProperty);
  }

  @Get(':id')
  @Can('property.read')
  @Serialize(null)
  async get(
    @Param(new ZodValidationPipe(bookingEndpoints.getProperty.params!)) p: { id: string },
  ): Promise<PropertyDetail> {
    const tx = currentTx();
    const [property] = await tx.select().from(properties).where(eq(properties.id, p.id));
    if (!property) throw new AppError('NOT_FOUND', { detail: 'Property not found' });
    const rts = await tx
      .select()
      .from(roomTypes)
      .where(and(eq(roomTypes.propertyId, p.id), eq(roomTypes.sandbox, false)))
      .orderBy(roomTypes.code);
    const plans = await tx
      .select()
      .from(ratePlans)
      .where(eq(ratePlans.propertyId, p.id))
      .orderBy(ratePlans.code);
    return {
      property: toProperty(property),
      roomTypes: rts.map((r) => ({
        id: r.id,
        propertyId: r.propertyId,
        code: r.code,
        name: r.name,
        maxOccupancy: r.maxOccupancy,
      })),
      ratePlans: plans.map((r) => ({
        id: r.id,
        propertyId: r.propertyId,
        code: r.code,
        name: r.name,
        cancellationPolicy: r.cancellationPolicy as CancellationPolicyCode,
        parentRatePlanId: r.parentRatePlanId,
        derivedAdjustmentBps: r.derivedAdjustmentBps,
      })),
    };
  }
}
