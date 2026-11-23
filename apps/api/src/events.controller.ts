import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import { companyEventInputSchema } from "@anvi/contracts";
import { PlatformStore } from "./platform.store";
import { EventsStore } from "./events.store";
import type { AppRequest } from "./auth";

const daysQuerySchema = z.object({
  days: z.coerce.number().int().min(1).max(365).optional(),
});

@Controller()
export class EventsController {
  private readonly events: EventsStore;

  constructor(@Inject(PlatformStore) store: PlatformStore) {
    this.events = new EventsStore(store);
  }

  @Get("api/v1/events")
  feed(@Req() req: AppRequest, @Query() query: Record<string, string>) {
    const parsed = daysQuerySchema.parse(query);
    return this.events.feed(req.actor, parsed.days ?? 45);
  }

  @Post("api/v1/events")
  create(@Req() req: AppRequest, @Body() body: unknown) {
    const input = companyEventInputSchema.parse(body);
    return this.events.createEvent(req.actor, input);
  }

  @Delete("api/v1/events/:id")
  delete(@Req() req: AppRequest, @Param("id") id: string) {
    return this.events.deleteEvent(req.actor, id);
  }
}
