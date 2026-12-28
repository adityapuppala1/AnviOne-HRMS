import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Put,
  Req,
} from "@nestjs/common";
import { z } from "zod";
import {
  hrSettingsLeaveTypeToggleSchema,
  hrSettingsUpdateSchema,
} from "@anvi/contracts";
import { type AppRequest } from "./auth";
import { parse } from "./http";
import { PlatformStore } from "./platform.store";
import { SettingsStore } from "./settings.store";

// Entity-scoped HR & portal settings (readable runtime view vs HR admin management).
@Controller()
export class SettingsController {
  private readonly settings: SettingsStore;

  constructor(@Inject(PlatformStore) store: PlatformStore) {
    this.settings = new SettingsStore(store);
  }

  @Get("api/v1/settings/runtime")
  runtime(@Req() req: AppRequest) {
    return this.settings.runtime(req.actor);
  }

  @Get("api/v1/settings/hr")
  adminOverview(@Req() req: AppRequest) {
    return this.settings.adminOverview(req.actor);
  }

  @Put("api/v1/settings/hr")
  update(@Req() req: AppRequest, @Body() body: unknown) {
    return this.settings.update(
      req.actor,
      parse(hrSettingsUpdateSchema, body),
      req.requestId,
    );
  }

  @Patch("api/v1/settings/hr/leave-types/:id")
  toggleLeaveType(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    const parsed = parse(hrSettingsLeaveTypeToggleSchema, body);
    return this.settings.toggleLeaveType(
      req.actor,
      parse(z.uuid(), id),
      parsed.active,
      req.requestId,
    );
  }
}
