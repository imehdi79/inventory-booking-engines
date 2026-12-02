import { Controller } from '@nestjs/common';
import { inventoryEndpoints as ep } from '@repo/contracts';
import type {
  IssueResult,
  Reservation,
  ReservationQuery,
  ReservationRequest,
} from '@repo/contracts';
import { BodyOf, Endpoint, ParamsOf, QueryOf } from '../http/endpoint.js';
import { requestScope } from '../http/actor.js';
import { ReservationsService } from './reservations.service.js';

@Controller()
export class ReservationsController {
  constructor(private readonly reservations: ReservationsService) {}

  @Endpoint(ep.listReservations, { serialize: null })
  list(@QueryOf(ep.listReservations) q: ReservationQuery): Promise<Reservation[]> {
    return this.reservations.list(requestScope().tx, q);
  }

  @Endpoint(ep.reserve, { serialize: null })
  reserve(@BodyOf(ep.reserve) body: ReservationRequest): Promise<Reservation> {
    const { tx, actor } = requestScope();
    return this.reservations.reserve(tx, actor, body);
  }

  @Endpoint(ep.fulfilReservation, { serialize: 'IssueResult' })
  fulfil(
    @ParamsOf(ep.fulfilReservation) p: { id: string },
    @BodyOf(ep.fulfilReservation) _b: object,
  ): Promise<IssueResult> {
    const { tx, actor } = requestScope();
    return this.reservations.fulfil(tx, actor, p.id);
  }

  @Endpoint(ep.releaseReservation, { serialize: null })
  release(
    @ParamsOf(ep.releaseReservation) p: { id: string },
    @BodyOf(ep.releaseReservation) _b: object,
  ): Promise<Reservation> {
    const { tx, actor } = requestScope();
    return this.reservations.release(tx, actor, p.id);
  }
}
