import {
  Body,
  Controller,
  Get,
  Post,
  Inject,
  Param,
  Req,
  Query,
} from "@nestjs/common";
import {
  financeBeneficiaryProposalSchema,
  financeBeneficiaryDecisionSchema,
  financeConfigInputSchema,
  financeAccountInputSchema,
  financePeriodInputSchema,
  financeAccountProposalSchema,
  financeFiscalProposalSchema,
  financeMasterDecisionSchema,
  financePageQuerySchema,
  financeJournalPrepareSchema,
  financeJournalDecisionSchema,
  financeJournalReverseSchema,
  financeJournalQuerySchema,
  financeTrialBalanceQuerySchema,
} from "@anvi/contracts";
import { z } from "zod";
import { PlatformStore } from "./platform.store";
import { FinanceBeneficiaryStore } from "./finance-beneficiary.store";
import { FinanceStore } from "./finance.store";
import { FinanceReviewStore } from "./finance-review.store";
import { FinanceLedgerStore } from "./finance-ledger.store";
import { parse } from "./http";
import type { AppRequest } from "./auth";

@Controller("api/v1/finance")
export class FinanceController {
  private readonly finance;
  private readonly reviews;
  private readonly ledger;
  private readonly beneficiaries;
  constructor(@Inject(PlatformStore) platform: PlatformStore) {
    this.finance = new FinanceStore(platform);
    this.reviews = new FinanceReviewStore(platform);
    this.ledger = new FinanceLedgerStore(platform);
    this.beneficiaries = new FinanceBeneficiaryStore(platform);
  }
  @Get("entities/:entityId/beneficiaries") beneficiariesList(
    @Req() req: AppRequest,
    @Param("entityId") entity: string,
    @Query() query: unknown,
  ) {
    return this.beneficiaries.list(
      req.actor,
      parse(z.uuid(), entity),
      parse(financePageQuerySchema, query),
    );
  }
  @Get("entities/:entityId/beneficiaries/:id") beneficiary(
    @Req() req: AppRequest,
    @Param("entityId") entity: string,
    @Param("id") id: string,
  ) {
    return this.beneficiaries.detail(
      req.actor,
      parse(z.uuid(), entity),
      parse(z.uuid(), id),
    );
  }
  @Get("entities/:entityId/beneficiary-proposals") beneficiaryReviews(
    @Req() req: AppRequest,
    @Param("entityId") entity: string,
    @Query() query: unknown,
  ) {
    const q = parse(
      financePageQuerySchema.extend({ beneficiaryId: z.uuid().optional() }),
      query,
    );
    return this.beneficiaries.reviews(
      req.actor,
      parse(z.uuid(), entity),
      { page: q.page, limit: q.limit },
      q.beneficiaryId,
    );
  }
  @Post("entities/:entityId/beneficiary-proposals") proposeBeneficiary(
    @Req() req: AppRequest,
    @Param("entityId") entity: string,
    @Body() body: unknown,
  ) {
    return this.beneficiaries.propose(
      req.actor,
      parse(z.uuid(), entity),
      parse(financeBeneficiaryProposalSchema, body),
      req.requestId,
    );
  }
  @Post("entities/:entityId/beneficiary-proposals/:id/decision")
  decideBeneficiary(
    @Req() req: AppRequest,
    @Param("entityId") entity: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.beneficiaries.decide(
      req.actor,
      parse(z.uuid(), entity),
      parse(z.uuid(), id),
      parse(financeBeneficiaryDecisionSchema, body),
      req.requestId,
    );
  }
  @Get("entities/:entityId/journals") journals(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Query() query: unknown,
  ) {
    return this.ledger.list(
      req.actor,
      parse(z.uuid(), entityId),
      parse(financeJournalQuerySchema, query),
    );
  }
  @Get("entities/:entityId/journals/:id") journal(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Param("id") id: string,
  ) {
    return this.ledger.detail(
      req.actor,
      parse(z.uuid(), entityId),
      parse(z.uuid(), id),
    );
  }
  @Post("entities/:entityId/journals") prepareJournal(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Body() body: unknown,
  ) {
    return this.ledger.prepare(
      req.actor,
      parse(z.uuid(), entityId),
      parse(financeJournalPrepareSchema, body),
      req.requestId,
    );
  }
  @Post("entities/:entityId/journals/:id/post") postJournal(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.ledger.post(
      req.actor,
      parse(z.uuid(), entityId),
      parse(z.uuid(), id),
      parse(financeJournalDecisionSchema, body),
      req.requestId,
    );
  }
  @Post("entities/:entityId/journals/:id/withdraw") withdrawJournal(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.ledger.withdraw(
      req.actor,
      parse(z.uuid(), entityId),
      parse(z.uuid(), id),
      parse(financeJournalDecisionSchema, body),
      req.requestId,
    );
  }
  @Post("entities/:entityId/journals/:id/reversal") reverseJournal(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.ledger.reverse(
      req.actor,
      parse(z.uuid(), entityId),
      parse(z.uuid(), id),
      parse(financeJournalReverseSchema, body),
      req.requestId,
    );
  }
  @Post("entities/:entityId/periods/:id/close") closePeriod(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.ledger.close(
      req.actor,
      parse(z.uuid(), entityId),
      parse(z.uuid(), id),
      parse(financeJournalDecisionSchema, body),
      req.requestId,
    );
  }
  @Get("entities/:entityId/trial-balance") trialBalance(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Query() query: unknown,
  ) {
    return this.ledger.trialBalance(
      req.actor,
      parse(z.uuid(), entityId),
      parse(financeTrialBalanceQuerySchema, query),
    );
  }
  @Get("entities/:entityId/reviews") reviewList(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Query() query: unknown,
  ) {
    return this.reviews.list(
      req.actor,
      parse(z.uuid(), entityId),
      parse(financePageQuerySchema, query),
    );
  }
  @Get("entities/:entityId/fiscal-years") fiscalYears(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
  ) {
    return this.reviews.fiscalYears(req.actor, parse(z.uuid(), entityId));
  }
  @Get("entities/:entityId/accounts/:accountId/history") accountHistory(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Param("accountId") accountId: string,
    @Query() query: unknown,
  ) {
    return this.reviews.history(
      req.actor,
      parse(z.uuid(), entityId),
      parse(z.uuid(), accountId),
      parse(financePageQuerySchema, query),
    );
  }
  @Post("entities/:entityId/account-proposals") proposeAccount(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Body() body: unknown,
  ) {
    return this.reviews.proposeAccount(
      req.actor,
      parse(z.uuid(), entityId),
      parse(financeAccountProposalSchema, body),
      req.requestId,
    );
  }
  @Post("entities/:entityId/fiscal-year-proposals") proposeFiscal(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Body() body: unknown,
  ) {
    return this.reviews.proposeFiscal(
      req.actor,
      parse(z.uuid(), entityId),
      parse(financeFiscalProposalSchema, body),
      req.requestId,
    );
  }
  @Post("entities/:entityId/proposals/:id/decision") decideMaster(
    @Req() req: AppRequest,
    @Param("entityId") entityId: string,
    @Param("id") id: string,
    @Body() body: unknown,
  ) {
    return this.reviews.decide(
      req.actor,
      parse(z.uuid(), entityId),
      parse(z.uuid(), id),
      parse(financeMasterDecisionSchema, body),
      req.requestId,
    );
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
