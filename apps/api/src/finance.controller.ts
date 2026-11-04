import { Controller, Get, Inject, Param, Req } from "@nestjs/common";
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
  @Get("entities/:entityId/readiness") readiness(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
  ) {
    return this.finance.readiness(req.actor, parse(z.uuid(), entityId));
  }
}
