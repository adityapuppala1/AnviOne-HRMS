import {
  Controller,
  Inject,
  Optional,
  Get,
  Post,
  Body,
  Param,
  Req,
  Query,
} from "@nestjs/common";
import { z } from "zod";
import {
  attendanceCheckInSchema,
  attendanceCheckOutSchema,
  attendanceCorrectionCreateSchema,
  attendanceCancelSchema,
  attendanceDecisionSchema,
  attendanceTeamQuerySchema,
} from "@anvi/contracts";
import { PlatformStore } from "./platform.store";
import { MailService } from "./mail.service";
import { AttendanceStore } from "./attendance.store";
import { parse } from "./http";
import { type AppRequest } from "./auth";

// Punches, team presence and corrections.
@Controller()
export class AttendanceController {
  private readonly attendance;
  constructor(
    @Inject(PlatformStore) store: PlatformStore,
    @Optional() @Inject(MailService) mail?: MailService,
  ) {
    this.attendance = new AttendanceStore(store, mail);
  }
  @Get("api/v1/attendance") attendanceOverview(
    @Req() req: AppRequest,
    @Query("month") month?: string,
  ) {
    return this.attendance.overview(req.actor, month);
  }
  @Get("api/v1/attendance/team") attendanceTeam(
    @Req() req: AppRequest,
    @Query() query: unknown,
  ) {
    return this.attendance.team(
      req.actor,
      parse(attendanceTeamQuerySchema, query),
    );
  }
  @Get("api/v1/employees/:id/attendance") employeeAttendance(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Query("month") month?: string,
  ) {
    return this.attendance.employeeOverview(
      req.actor,
      parse(z.uuid(), id),
      month,
    );
  }
  @Get("api/v1/attendance/attempts") attendanceAttempts(
    @Req() req: AppRequest,
  ) {
    return this.attendance.attempts(req.actor);
  }
  @Post("api/v1/attendance/check-in") checkIn(
    @Req() req: AppRequest,
    @Body() body: unknown,
  ) {
    const parsed = parse(attendanceCheckInSchema, body ?? {});
    return this.attendance.checkIn(req.actor, parsed, req.requestId);
  }
  @Post("api/v1/attendance/check-out") checkOut(
    @Req() req: AppRequest,
    @Body() body: unknown,
  ) {
    const parsed = parse(attendanceCheckOutSchema, body);
    return this.attendance.checkOut(req.actor, parsed, req.requestId);
  }
  @Post("api/v1/attendance/corrections") requestCorrection(
    @Req() req: AppRequest,
    @Body() body: unknown,
  ) {
    return this.attendance.requestCorrection(
      req.actor,
      parse(attendanceCorrectionCreateSchema, body),
      req.requestId,
    );
  }
  @Post("api/v1/attendance/corrections/:id/cancel") cancelCorrection(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.attendance.cancelCorrection(
      req.actor,
      parse(z.uuid(), id),
      parse(attendanceCancelSchema, body).version,
      req.requestId,
    );
  }
  @Post("api/v1/attendance/corrections/:id/decision") decideCorrection(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.attendance.decideCorrection(
      req.actor,
      parse(z.uuid(), id),
      parse(attendanceDecisionSchema, body),
      req.requestId,
    );
  }
}
