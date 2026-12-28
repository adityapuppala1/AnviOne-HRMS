import {
  Body,
  Controller,
  Get,
  Inject,
  Optional,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import {
  wfhCancelSchema,
  wfhDecisionSchema,
  wfhRequestCreateSchema,
} from "@anvi/contracts";
import { type AppRequest } from "./auth";
import { parse } from "./http";
import { PlatformStore } from "./platform.store";
import { MailService } from "./mail.service";
import { WfhStore } from "./wfh.store";

@Controller()
export class WfhController {
  private readonly wfh: WfhStore;

  constructor(
    @Inject(PlatformStore) store: PlatformStore,
    @Optional() @Inject(MailService) mail?: MailService,
  ) {
    this.wfh = new WfhStore(store, mail);
  }

  @Get("api/v1/wfh")
  list(@Req() req: AppRequest) {
    return this.wfh.list(req.actor);
  }

  @Post("api/v1/wfh/requests")
  create(@Req() req: AppRequest, @Body() body: unknown) {
    return this.wfh.create(
      req.actor,
      parse(wfhRequestCreateSchema, body),
      req.requestId,
    );
  }

  @Post("api/v1/wfh/requests/:id/cancel")
  cancel(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.wfh.cancel(
      req.actor,
      parse(z.uuid(), id),
      parse(wfhCancelSchema, body).version,
      req.requestId,
    );
  }

  @Post("api/v1/wfh/requests/:id/decision")
  decide(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.wfh.decide(
      req.actor,
      parse(z.uuid(), id),
      parse(wfhDecisionSchema, body),
      req.requestId,
    );
  }
}
