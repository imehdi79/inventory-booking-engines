import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  bookingEndpoints,
  type Booking,
  type BookingDetail,
  type BookingQuery,
  type BookingSummary,
  type CancellationQuote,
  type ConfirmRequest,
  type HoldRequest,
  type Page,
} from '@repo/contracts';
import { ZodValidationPipe } from '@repo/server-kit';
import { Can, Serialize, currentTx, getRequestContext } from '@repo/tenancy';
import { actorFromContext } from '../common/actor.js';
import { BookingQueries } from './booking.queries.js';
import { BookingService } from './booking.service.js';

const idPipe = new ZodValidationPipe(bookingEndpoints.getBooking.params!);
type Id = { id: string };

@Controller('bookings')
export class BookingsController {
  constructor(
    private readonly bookings: BookingService,
    private readonly queries: BookingQueries,
  ) {}

  @Post()
  @Can('booking.create')
  @Serialize('Booking')
  hold(
    @Body(new ZodValidationPipe(bookingEndpoints.hold.body!)) body: HoldRequest,
  ): Promise<Booking> {
    return this.bookings.hold(currentTx(), actorFromContext(getRequestContext()), body);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @Can('booking.confirm')
  @Serialize('Booking')
  confirm(
    @Param(idPipe) p: Id,
    @Body(new ZodValidationPipe(bookingEndpoints.confirm.body!)) body: ConfirmRequest,
  ): Promise<Booking> {
    return this.bookings.confirm(
      currentTx(),
      actorFromContext(getRequestContext()),
      p.id,
      body.paymentToken,
    );
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @Can('booking.cancel')
  @Serialize('Booking')
  cancel(
    @Param(idPipe) p: Id,
    @Body(new ZodValidationPipe(bookingEndpoints.cancel.body!)) _body: unknown,
  ): Promise<Booking> {
    return this.bookings.cancel(currentTx(), actorFromContext(getRequestContext()), p.id);
  }

  @Get(':id/cancellation-quote')
  @Can('booking.read')
  @Serialize('CancellationQuote')
  quote(@Param(idPipe) p: Id): Promise<CancellationQuote> {
    return this.bookings.quote(currentTx(), p.id);
  }

  @Get()
  @Can('booking.read')
  @Serialize('BookingSummary')
  list(
    @Query(new ZodValidationPipe(bookingEndpoints.listBookings.query!)) q: BookingQuery,
  ): Promise<Page<BookingSummary>> {
    return this.queries.list(currentTx(), actorFromContext(getRequestContext()), q);
  }

  @Get(':id')
  @Can('booking.read')
  @Serialize('BookingDetail')
  detail(@Param(idPipe) p: Id): Promise<BookingDetail> {
    return this.queries.detail(currentTx(), p.id);
  }
}
