import {
  Controller,
  Inject,
  Get,
  Post,
  Body,
  Param,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { z } from "zod";
import {
  documentUploadFieldsSchema,
  documentWithdrawSchema,
  documentDecisionSchema,
} from "@anvi/contracts";
import { PlatformStore } from "./platform.store";
import { MailService } from "./mail.service";
import { DocumentStore, type UploadedFile as Upload } from "./document.store";
import { MAX_DOCUMENT_BYTES } from "./document.validation";
import { parse } from "./http";
import { type AppRequest } from "./auth";

// RFC 5987 forbids ' ( ) * ! unescaped in extended parameter values.
const encodeRfc5987 = (value: string) =>
  encodeURIComponent(value).replace(
    /['()*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

// Employee documents: uploads, HR verification and audited downloads.
@Controller()
export class DocumentController {
  private readonly documents;
  constructor(
    @Inject(PlatformStore) store: PlatformStore,
    @Inject(MailService) mail: MailService,
  ) {
    this.documents = new DocumentStore(store, mail);
  }
  @Get("api/v1/documents") mine(@Req() req: AppRequest) {
    return this.documents.mine(req.actor);
  }
  @Get("api/v1/employees/:id/documents") forEmployee(
    @Req() req: AppRequest,
    @Param("id") id: string,
  ) {
    return this.documents.forEmployee(req.actor, parse(z.uuid(), id));
  }
  @Get("api/v1/documents/review") review(@Req() req: AppRequest) {
    return this.documents.review(req.actor);
  }
  @Post("api/v1/documents")
  @UseInterceptors(
    FileInterceptor("file", {
      limits: {
        fileSize: MAX_DOCUMENT_BYTES,
        files: 1,
        fields: 2,
        parts: 3,
        fieldSize: 200,
      },
    }),
  )
  upload(
    @Req() req: AppRequest,
    @Body() body: unknown,
    @UploadedFile() file: Upload | undefined,
  ) {
    return this.documents.upload(
      req.actor,
      parse(documentUploadFieldsSchema, body),
      file,
      req.requestId,
    );
  }
  @Post("api/v1/documents/:id/withdraw") withdraw(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.documents.withdraw(
      req.actor,
      parse(z.uuid(), id),
      parse(documentWithdrawSchema, body).version,
      req.requestId,
    );
  }
  @Post("api/v1/documents/:id/decision") decide(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.documents.decide(
      req.actor,
      parse(z.uuid(), id),
      parse(documentDecisionSchema, body),
      req.requestId,
    );
  }
  @Get("api/v1/documents/:id/content") async content(
    @Req() req: AppRequest,
    @Param("id") id: string,
    @Query("inline") inline: string | undefined,
    @Res() res: Response,
  ) {
    const file = await this.documents.content(
      req.actor,
      parse(z.uuid(), id),
      req.requestId,
    );
    const ascii = file.fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, "");
    const dispositionType = inline === "true" ? "inline" : "attachment";
    if (inline === "true") {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self' blob: data:; frame-ancestors 'self' http://localhost:5173 http://127.0.0.1:5173",
      );
      res.setHeader("X-Frame-Options", "SAMEORIGIN");
    }
    res
      .status(200)
      .set({
        "Content-Type": file.contentType,
        "Content-Length": String(file.bytes.length),
        "Content-Disposition": `${dispositionType}; filename="${ascii}"; filename*=UTF-8''${encodeRfc5987(file.fileName)}`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      })
      .end(file.bytes);
  }
}
