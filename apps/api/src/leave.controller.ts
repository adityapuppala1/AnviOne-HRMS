import {
  Controller,
  Inject,
  Optional,
  Get,
  Post,
  Body,
  Param,
  Query,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import {
  leaveApprovalsQuerySchema,
  leaveRequestCreateSchema,
  leaveCancelSchema,
  leaveDecisionSchema,
} from "@anvi/contracts";
import { PlatformStore } from "./platform.store";
import { MailService } from "./mail.service";
import { LeaveStore } from "./leave.store";
import { parse } from "./http";
import { type AppRequest } from "./auth";

// Leave balances, requests and decisions.
@Controller()
export class LeaveController {
  private readonly leave;
  constructor(
    @Inject(PlatformStore) store: PlatformStore,
    @Optional() @Inject(MailService) mail?: MailService,
  ) {
    this.leave = new LeaveStore(store, mail);
  }
  @Get("api/v1/leave") leaveOverview(@Req() req: AppRequest) {
    return this.leave.overview(req.actor);
  }
  @Get("api/v1/leave/approvals") leaveApprovals(
    @Req() req: AppRequest,
    @Query() query: unknown,
  ) {
    return this.leave.approvals(
      req.actor,
      parse(leaveApprovalsQuerySchema, query),
    );
  }
  @Get("api/v1/employees/:id/leave") employeeLeave(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Query() query: unknown,
  ) {
    const parsedQuery = parse(
      z.strictObject({
        year: z.coerce.number().int().min(2000).max(2100).optional(),
      }),
      query,
    );
    return this.leave.employeeOverview(
      req.actor,
      parse(z.uuid(), id),
      parsedQuery.year,
    );
  }
  @Post("api/v1/leave/requests") requestLeave(
    @Req() req: AppRequest,
    @Body() body: unknown,
  ) {
    return this.leave.create(
      req.actor,
      parse(leaveRequestCreateSchema, body),
      req.requestId,
    );
  }
  @Post("api/v1/leave/requests/:id/cancel") cancelLeave(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.leave.cancel(
      req.actor,
      parse(z.uuid(), id),
      parse(leaveCancelSchema, body),
      req.requestId,
    );
  }
  @Post("api/v1/leave/requests/:id/decision") decideLeave(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.leave.decide(
      req.actor,
      parse(z.uuid(), id),
      parse(leaveDecisionSchema, body),
      req.requestId,
    );
  }
}
