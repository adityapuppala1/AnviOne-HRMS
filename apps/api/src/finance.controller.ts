import {
  Body,
  Controller,
  Get,
  Post,
  Inject,
  Param,
  Req,
} from "@nestjs/common";
import {
  financeConfigInputSchema,
  financeAccountInputSchema,
  financePeriodInputSchema,
} from "@anvi/contracts";
import { z } from "zod";
import { PlatformStore } from "./platform.store";
import { FinanceStore } from "./finance.store";
import { parse } from "./http";
import type { AppRequest } from "./auth";

@Controller("api/v1/finance")
export class FinanceController {
  private readonly finance;
  constructor(@Inject(PlatformStore) platform: PlatformStore) {
    this.finance = new FinanceStore(platform);
  }
  @Get("workspace") workspace(@Req() req: AppRequest) {
    return this.finance.workspace(req.actor);
  }
  @Get("entities/:entityId/accounting") accounting(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
  ) {
    return this.finance.accounting(req.actor, parse(z.uuid(), entityId));
  }
  @Post("entities/:entityId/accounting/config") configure(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Body() body: unknown,
  ) {
    return this.finance.configure(
      req.actor,
      parse(z.uuid(), entityId),
      parse(financeConfigInputSchema, body),
      req.requestId,
    );
  }
  @Post("entities/:entityId/accounting/accounts") account(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Body() body: unknown,
  ) {
    return this.finance.addAccount(
      req.actor,
      parse(z.uuid(), entityId),
      parse(financeAccountInputSchema, body),
      req.requestId,
    );
  }
  @Post("entities/:entityId/accounting/periods") period(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Body() body: unknown,
  ) {
    return this.finance.addPeriod(
      req.actor,
      parse(z.uuid(), entityId),
      parse(financePeriodInputSchema, body),
      req.requestId,
    );
  }
  @Get("entities/:entityId/readiness") readiness(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
  ) {
    return this.finance.readiness(req.actor, parse(z.uuid(), entityId));
  }
}
